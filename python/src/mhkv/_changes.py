"""Change listeners: subscriptions, the batches they are given, and the async iterators over
them."""

from __future__ import annotations

import asyncio
import enum
import threading
import weakref
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final, Self, final, overload

from . import _raw
from ._converters import TypeSpec
from ._keys import MISSING, DefaultedKey, Key, name_of

if TYPE_CHECKING:
    from ._store import Store


# MARK: - Callbacks
#
# A callback's context is the `id` of its subscription, which is looked up here, and not a
# pointer to a Python object, so the library holds nothing that Python could free under it.
# A subscription stays in `_contexts` until the library says, through `_on_release`, that
# the callback will not be called again. That can be after the subscription is cancelled,
# when another thread is in the middle of a call.

_contexts: dict[int, Subscription] = {}

#: The subscriptions the library has finished with, whose handles are still to be freed.
#: They are not freed from `_release`, which the library can call while it holds a lock that
#: freeing a handle takes.
_released: deque[Subscription] = deque()


def free_released() -> None:
    """Frees the handles of the subscriptions the library has finished with."""
    while True:
        try:
            subscription = _released.popleft()
        except IndexError:
            return
        subscription._free()


def _change(context: int | None, batch: Any) -> None:
    # An error that is raised here does not cross into the library: `ctypes` hands it to
    # `sys.unraisablehook`.
    subscription = _contexts.get(context or 0)
    if subscription is None or subscription._cancelled:
        return
    # The batch and its keys are only valid until this returns, so both are copied.
    subscription._deliver(_kind_of(batch.contents))


def _integrity_failure(context: int | None, id: bytes, kind: int) -> None:
    subscription = _contexts.get(context or 0)
    if subscription is None or subscription._cancelled:
        return
    subscription._deliver(id.decode("utf-8", "replace"), kind)


def _release(context: int | None) -> None:
    subscription = _contexts.pop(context or 0, None)
    if subscription is not None:
        _released.append(subscription)


# The function pointers the library is given. They live as long as the module does, which is
# longer than anything the library could call them for.
_on_change: Final = _raw.mhkv_change_callback(_change)
_on_integrity_failure: Final = _raw.mhkv_integrity_failure_callback(_integrity_failure)
_on_release: Final = _raw.mhkv_context_release(_release)


@final
class Subscription:
    """A registration of a listener, which `cancel` ends.

    ::

        subscription = store.subscribe(on_change)
        ...
        subscription.cancel()

    It is also a context manager, which cancels on the way out::

        with store.subscribe(on_change):
            ...

    A subscription runs until it is cancelled or its store is closed. Letting go of it does
    not cancel it, so a listener that is meant to last for the life of the store needs no
    one to hold its subscription.
    """

    __slots__ = ("_cancelled", "_deliver", "_handle", "_lock")

    def __init__(self) -> None:
        raise TypeError("A Subscription is made by subscribing, and not by calling its class.")

    @classmethod
    def _make(cls, deliver: Callable[..., object]) -> Subscription:
        self = object.__new__(cls)
        self._deliver = deliver
        self._handle = None
        self._cancelled = False
        # Reentrant, because a cancel can run where the garbage collector chooses to.
        self._lock = threading.RLock()
        return self

    _deliver: Callable[..., object]
    _handle: int | None
    _cancelled: bool
    _lock: threading.RLock

    def cancel(self) -> None:
        """Stops the listener from being called. Cancelling twice does nothing more.

        A call that another thread already has under way may still finish afterwards.
        """
        self._cancelled = True
        self._free()

    def _free(self) -> None:
        """Gives the handle back to the library, which is how the library cancels."""
        with self._lock:
            handle, self._handle = self._handle, None
        if handle is not None:
            _raw.mhkv_subscription_cancel(handle)

    @property
    def cancelled(self) -> bool:
        """Whether the subscription has been cancelled.

        A subscription that its store's closing ended is not cancelled, though its listener
        is no longer called either.
        """
        return self._cancelled

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc: object) -> None:
        self.cancel()

    def __repr__(self) -> str:
        return f"<mhkv.Subscription{' cancelled' if self._cancelled else ''}>"


def subscribe(
    deliver: Callable[..., object], callback: Any, function: Any, *arguments: Any
) -> Subscription:
    """Makes a subscription that hands `deliver` what the library calls `callback` with.

    `function` is the function of the library that subscribes, and `arguments` are what it
    takes ahead of the context.
    """
    free_released()
    subscription = Subscription._make(deliver)
    context = id(subscription)
    _contexts[context] = subscription
    try:
        subscription._handle = function(*arguments, context, callback, _on_release)
    except BaseException:
        del _contexts[context]
        raise
    return subscription


def subscribe_to_changes(
    store: Store,
    on_change: Callable[[ChangeBatch], object],
    key: str | Key[Any] | None = None,
    under: str | None = None,
    separator: str = ".",
) -> Subscription:
    if not callable(on_change):
        raise TypeError("A listener must be callable.")
    if key is not None and under is not None:
        raise TypeError("A subscription follows a key or the keys under a prefix, and not both.")

    def deliver(kind: ChangeKind) -> None:
        on_change(ChangeBatch(store, kind))

    handle = store._handle
    if key is not None:
        return subscribe(
            deliver, _on_change, _raw.mhkv_store_subscribe_key, handle, name_of(key)[1]
        )
    if under is not None:
        return subscribe(
            deliver,
            _on_change,
            _raw.mhkv_store_subscribe_under,
            handle,
            _raw.c_string(under),
            _raw.c_string(separator),
        )
    return subscribe(deliver, _on_change, _raw.mhkv_store_subscribe, handle)


def subscribe_to_integrity_failures(deliver: Callable[[str, int], object]) -> Subscription:
    return subscribe(deliver, _on_integrity_failure, _raw.mhkv_subscribe_to_integrity_failures)


# MARK: - Batches


@final
class WholeStoreReason(enum.IntEnum):
    """Why any key of a store may read differently, in a `WholeStore` change."""

    #: Another process, or another copy of MMKV in this process, changed keys the store could
    #: not identify. A reason this version has no name for is this one too.
    EXTERNAL_CHANGE = _raw.MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE
    #: The store was resumed. Reads were turned away while it was suspended, and another process
    #: may have changed it in the meantime.
    RESUMED = _raw.MHKV_WHOLE_STORE_REASON_RESUMED
    #: The store was overwritten with its copy in a backup.
    RESTORED_FROM_BACKUP = _raw.MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP
    #: The store was closed, so every value now reads as missing. This is the last batch a
    #: listener is given.
    CLOSED = _raw.MHKV_WHOLE_STORE_REASON_CLOSED

    @property
    def is_external(self) -> bool:
        """Whether the reason is a change from outside this package: `EXTERNAL_CHANGE` and
        `RESUMED`."""
        return self in (WholeStoreReason.EXTERNAL_CHANGE, WholeStoreReason.RESUMED)


@final
@dataclass(frozen=True, slots=True)
class LocalKeys:
    """One operation set or removed these keys, through this package, in this process."""

    #: The keys, each once, in the order they first changed.
    keys: tuple[str, ...]


@final
@dataclass(frozen=True, slots=True)
class ExternalKeys:
    """Another process, or another copy of MMKV in this process, set or removed these keys.

    They are the keys that may read differently: every key the other process wrote since the
    store last looked, or, when it rewrote the whole file, every key whose value is now
    different.
    """

    #: The keys, each once.
    keys: tuple[str, ...]


@final
@dataclass(frozen=True, slots=True)
class WholeStore:
    """Any key may read differently, and the store cannot say which."""

    #: Why.
    reason: WholeStoreReason


#: What a `ChangeBatch` changed.
type ChangeKind = LocalKeys | ExternalKeys | WholeStore


def _kind_of(contents: Any) -> ChangeKind:
    """What a `mhkv_change_batch` says changed. A kind or a reason a later version of the
    library added is taken to mean that any key may have changed from outside."""
    kind = contents.kind
    if kind in (_raw.MHKV_CHANGE_LOCAL_KEYS, _raw.MHKV_CHANGE_EXTERNAL_KEYS):
        keys = tuple(
            contents.keys[index].decode("utf-8", "replace") for index in range(contents.key_count)
        )
        return LocalKeys(keys) if kind == _raw.MHKV_CHANGE_LOCAL_KEYS else ExternalKeys(keys)
    reason = contents.whole_store_reason
    return WholeStore(
        WholeStoreReason(reason) if reason in WholeStoreReason else WholeStoreReason.EXTERNAL_CHANGE
    )


@final
@dataclass(frozen=True, slots=True)
class ChangeBatch:
    """One change to a store: what one operation set or removed here, what another process
    set or removed, or a change that may have touched any key.

    An operation is one call, such as `Store.remove_under`, or everything a `Store.locked`
    block does, so a block that writes three keys is one batch of three, delivered after
    all three are written. A batch is only ever one kind of change::

        def on_change(batch: ChangeBatch) -> None:
            match batch.kind:
                case LocalKeys(keys):
                    upload(keys)
                case ExternalKeys(keys):
                    refresh(keys)
                case WholeStore(WholeStoreReason.CLOSED):
                    stop()
                case WholeStore():
                    reload_everything()

    An operation that notices another process's changes before making its own is reported as
    two batches: the external one first, and then its own.

    A batch is a copy, so it can be kept after the listener returns. It holds no values:
    `get` reads the store, and gives what the store holds when it is called, which is what
    the operation wrote unless something has written since.
    """

    #: The store that changed.
    store: Store
    #: What changed: `LocalKeys`, `ExternalKeys` or `WholeStore`. For a subscription to a key
    #: or a prefix, it names only the keys that subscription follows.
    kind: ChangeKind

    @property
    def keys(self) -> tuple[str, ...]:
        """The keys that were set or removed, here or by another process, each once. It is
        empty for a `WholeStore` change, after which any key may read differently."""
        kind = self.kind
        return () if isinstance(kind, WholeStore) else kind.keys

    @property
    def is_external(self) -> bool:
        """Whether the change came from another process, or another copy of MMKV in this
        process, and not through this package. Resuming a store counts, since another process
        may have changed it in the meantime."""
        kind = self.kind
        if isinstance(kind, WholeStore):
            return kind.reason.is_external
        return isinstance(kind, ExternalKeys)

    def has_change_candidate(self, key: str | Key[Any], /) -> bool:
        """Whether this batch may have changed the value of `key`, a string or a typed key: it
        names `key`, or it is a `WholeStore` change."""
        return isinstance(self.kind, WholeStore) or key in self

    def has_change_candidates_under(self, prefix: str, /, *, separator: str = ".") -> bool:
        """Whether this batch may have changed the value of `prefix` or of any key under it: it
        names such a key, or it is a `WholeStore` change.

        A key is under `prefix` when it starts with `prefix` and then `separator`, as for
        `Store.subscribe`. An empty `prefix` has every key under it.
        """
        if isinstance(self.kind, WholeStore):
            return True
        start = prefix + separator if prefix else ""
        return any(
            key == prefix or (key.startswith(start) and len(key) > len(start)) for key in self.keys
        )

    def __contains__(self, key: object, /) -> bool:
        """Whether `key`, a string or a typed key, is among `keys`. It is not among those of a
        `WholeStore` change, which may have changed it: see `has_change_candidate`."""
        return (key.name if isinstance(key, Key) else key) in self.keys

    @overload
    def get[T](self, key: DefaultedKey[T], /) -> T: ...
    @overload
    def get[T](self, key: Key[T], /) -> T | None: ...
    @overload
    def get[T, D](self, key: Key[T], /, *, default: D) -> T | D: ...
    @overload
    def get[T](self, key: str, type: TypeSpec[T], /) -> T | None: ...
    @overload
    def get[T, D](self, key: str, type: TypeSpec[T], /, *, default: D) -> T | D: ...
    def get(self, key: Any, type: Any = MISSING, /, *, default: Any = MISSING) -> Any:
        """Reads a value from the store the batch came from, as `Store.get` does."""
        return self.store.get(key, type, default=default)


# MARK: - Async iterators


def _finish(future: asyncio.Future[None]) -> None:
    if not future.done():
        future.set_result(None)


class _Wakeup:
    """Lets any thread wake the one task that waits here.

    A wake-up that comes while nothing waits is kept for the next wait, and several are
    kept as one.
    """

    __slots__ = ("_is_set", "_lock", "_waiting")

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._is_set = False
        self._waiting: tuple[asyncio.AbstractEventLoop, asyncio.Future[None]] | None = None

    def set(self) -> None:
        with self._lock:
            self._is_set = True
            waiting, self._waiting = self._waiting, None
        if waiting is not None:
            loop, future = waiting
            try:
                loop.call_soon_threadsafe(_finish, future)
            except RuntimeError:
                pass  # The loop has closed, so nothing is waiting any more.

    async def wait(self) -> None:
        while True:
            with self._lock:
                if self._is_set:
                    self._is_set = False
                    return
                if self._waiting is not None:
                    raise RuntimeError("Another task is already waiting on this iterator.")
                loop = asyncio.get_running_loop()
                future = loop.create_future()
                self._waiting = (loop, future)
            try:
                await future
            finally:
                with self._lock:
                    if self._waiting is not None and self._waiting[1] is future:
                        self._waiting = None


class _Follower:
    """What the two async iterators share: a subscription that wakes the task that waits.

    The iteration is over once the subscription is cancelled.
    """

    __slots__ = ("__weakref__", "_store", "_subscription", "_wakeup")

    def __init__(
        self, store: Store, key: str | Key[Any] | None, under: str | None, separator: str
    ) -> None:
        self._store = store
        self._wakeup = _Wakeup()
        # The subscription must not keep the iterator alive, so that letting go of the
        # iterator is enough to stop following.
        weak = weakref.ref(self)

        def on_change(batch: ChangeBatch) -> None:
            follower = weak()
            if follower is not None:
                follower._add(batch)
                follower._wakeup.set()

        self._subscription = subscribe_to_changes(store, on_change, key, under, separator)
        weakref.finalize(self, self._subscription.cancel)

    def _add(self, batch: ChangeBatch) -> None:
        """Keeps what the iterator needs of a batch, on the thread that delivered it."""

    def __aiter__(self) -> Self:
        return self

    async def aclose(self) -> None:
        """Stops following the store, and ends the iteration."""
        self._subscription.cancel()
        self._wakeup.set()


class ChangeQueue:
    """Changes waiting to be delivered, merged so that at most one batch of each kind waits.

    Waiting local keys become one batch, and waiting external keys another, each with its keys
    once, in the order they first changed. A whole-store change waits once for each reason, and
    makes the external keys that wait with it redundant, since it already says any key may have
    changed. Local keys are never dropped, so a consumer always learns of each key this process
    wrote. The batches keep the order in which the first of each was added.

    These are the rules of `MMKVStore.changes` in Swift.
    """

    __slots__ = ("_batches", "_keys")

    def __init__(self) -> None:
        #: The waiting batches in order: a class that names keys, or a whole-store change.
        self._batches: list[type[LocalKeys] | type[ExternalKeys] | WholeStore] = []
        #: The keys of the classes in `_batches`. A dict keeps each once, in the order added.
        self._keys: dict[type[LocalKeys] | type[ExternalKeys], dict[str, None]] = {}

    def add(self, kind: ChangeKind) -> None:
        if isinstance(kind, WholeStore):
            if kind not in self._batches:
                if self._keys.pop(ExternalKeys, None) is not None:
                    self._batches.remove(ExternalKeys)
                self._batches.append(kind)
            return
        if not kind.keys:
            return
        cls = type(kind)
        if cls is ExternalKeys and any(isinstance(batch, WholeStore) for batch in self._batches):
            return
        if cls not in self._keys:
            self._keys[cls] = {}
            self._batches.append(cls)
        self._keys[cls].update(dict.fromkeys(kind.keys))

    def remove_first(self) -> ChangeKind | None:
        """Removes and returns the batch that has waited longest."""
        if not self._batches:
            return None
        batch = self._batches.pop(0)
        return batch if isinstance(batch, WholeStore) else batch(tuple(self._keys.pop(batch)))


class Changes(_Follower):
    """The async iterator `Store.changes` returns."""

    __slots__ = ("_has_closed", "_lock", "_queue")

    def __init__(
        self, store: Store, key: str | Key[Any] | None, under: str | None, separator: str
    ) -> None:
        self._lock = threading.Lock()
        self._queue = ChangeQueue()
        self._has_closed = False
        super().__init__(store, key, under, separator)
        if store.closed:
            self._has_closed = True

    def _add(self, batch: ChangeBatch) -> None:
        with self._lock:
            self._queue.add(batch.kind)
            # A closed store tells its listeners so once, and nothing after that.
            if batch.kind == WholeStore(WholeStoreReason.CLOSED):
                self._has_closed = True

    async def __anext__(self) -> ChangeBatch:
        while not self._subscription.cancelled:
            with self._lock:
                kind = self._queue.remove_first()
                has_closed = self._has_closed
            if kind is not None:
                return ChangeBatch(self._store, kind)
            if has_closed:
                self._subscription.cancel()
                break
            await self._wakeup.wait()
        raise StopAsyncIteration


class Values[T](_Follower):
    """The async iterator `Store.values` returns."""

    __slots__ = ("_default", "_read")

    def __init__(
        self, store: Store, key: str | Key[Any], read: Callable[[], T | None], default: T | None
    ) -> None:
        self._read = read
        #: What a missing value is produced as.
        self._default = default
        super().__init__(store, key, None, ".")
        # The first element is the value the store holds now.
        self._wakeup.set()

    async def __anext__(self) -> T | None:
        while not self._subscription.cancelled:
            await self._wakeup.wait()
            if self._subscription.cancelled or self._store.closed:
                break
            try:
                value = self._read()
            except BaseException:
                # A value that cannot be read ends the sequence, as it does an iteration.
                self._subscription.cancel()
                raise
            if value is None and self._store.suspended:
                # Nothing can be read while the store is suspended. Resuming wakes this.
                continue
            return self._default if value is None else value
        self._subscription.cancel()
        raise StopAsyncIteration
