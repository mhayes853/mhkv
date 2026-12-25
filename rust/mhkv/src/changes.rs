use std::collections::{HashSet, VecDeque};
use std::ffi::c_void;
use std::fmt;
use std::ptr;
use std::sync::atomic::{AtomicPtr, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use mhkv_sys as raw;

use crate::converter::Converter;
use crate::ffi_util::{catch_callback_panic, cstr_to_cow};
use crate::key::{AsKeyName, ReadableKey};
use crate::store::{Store, StoreInner};
use crate::value::ReadValue;

/// A handle to an active callback registration.
///
/// Dropping a `Subscription` cancels it automatically. Call [`Subscription::cancel`] to cancel
/// early (cancelling more than once is harmless), or [`Subscription::detach`] to keep the
/// subscription active until the store is dropped or closed.
pub struct Subscription {
    raw: AtomicPtr<raw::mhkv_subscription>,
    owner: Option<Arc<StoreInner>>,
}

// SAFETY: `mhkv_subscription_cancel` may be called from any thread, and `raw` is accessed
// atomically via `swap` so cancellation happens at most once.
unsafe impl Send for Subscription {}
unsafe impl Sync for Subscription {}

impl Subscription {
    pub(crate) fn new(ptr: *mut raw::mhkv_subscription, owner: Option<Arc<StoreInner>>) -> Self {
        Self {
            raw: AtomicPtr::new(ptr),
            owner,
        }
    }

    /// Cancels the subscription. Calling `cancel` more than once is harmless.
    pub fn cancel(&self) {
        let ptr = self.raw.swap(ptr::null_mut(), Ordering::AcqRel);
        if !ptr.is_null() {
            // SAFETY: `ptr` was returned by a `mhkv_*subscribe*` function and has not been
            // cancelled before.
            unsafe { raw::mhkv_subscription_cancel(ptr) };
        }
    }

    /// Detaches the subscription so dropping this handle does not cancel it.
    ///
    /// For store subscriptions, the handle is retained by the [`Store`] and released when the
    /// last handle to the store is dropped. For process-global subscriptions (such as integrity
    /// failure listeners), the listener remains active for the lifetime of the process.
    pub fn detach(self) {
        let ptr = self.raw.swap(ptr::null_mut(), Ordering::AcqRel);
        if !ptr.is_null() {
            if let Some(owner) = self.owner.as_ref() {
                owner.retain_detached_subscription(ptr);
            }
        }
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.cancel();
    }
}

impl fmt::Debug for Subscription {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let active = !self.raw.load(Ordering::Acquire).is_null();
        f.debug_struct("Subscription")
            .field("active", &active)
            .finish()
    }
}

/// What a [`ChangeBatch`] changed.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum ChangeKind {
    /// One operation set or removed these keys through `mhkv`, in this process. Each key is here
    /// once, in the order it first changed.
    ///
    /// An operation is one call, such as [`Store::remove_under`], or everything done while an
    /// exclusive lock is held.
    LocalKeys(Vec<String>),
    /// Another process, or another copy of MMKV in this process, set or removed these keys. Each
    /// key is here once.
    ///
    /// The keys are those that may read differently: every key the other process wrote since the
    /// store last looked, or, when it rewrote the whole file, every key whose value is now
    /// different.
    ExternalKeys(Vec<String>),
    /// Any key may read differently, and the store can't say which.
    WholeStore(WholeStoreReason),
}

impl ChangeKind {
    /// The keys the change names, which a [`ChangeKind::WholeStore`] change does not.
    pub fn keys(&self) -> &[String] {
        match self {
            Self::LocalKeys(keys) | Self::ExternalKeys(keys) => keys,
            Self::WholeStore(_) => &[],
        }
    }

    /// Whether the change came from another process or another copy of MMKV in this process,
    /// rather than through `mhkv`.
    pub const fn is_external(&self) -> bool {
        match self {
            Self::LocalKeys(_) => false,
            Self::ExternalKeys(_) => true,
            Self::WholeStore(reason) => reason.is_external(),
        }
    }

    fn has_change_candidate(&self, is_candidate: impl Fn(&str) -> bool) -> bool {
        match self {
            Self::LocalKeys(keys) | Self::ExternalKeys(keys) => {
                keys.iter().any(|key| is_candidate(key))
            }
            Self::WholeStore(_) => true,
        }
    }

    fn from_raw(kind: u32, reason: i32, keys: Vec<String>) -> Self {
        match kind {
            raw::MHKV_CHANGE_LOCAL_KEYS => Self::LocalKeys(keys),
            raw::MHKV_CHANGE_EXTERNAL_KEYS => Self::ExternalKeys(keys),
            _ => Self::WholeStore(WholeStoreReason::from_raw(reason)),
        }
    }
}

/// Why any key of a store may read differently, in a [`ChangeKind::WholeStore`] change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum WholeStoreReason {
    /// Another process, or another copy of MMKV in this process, changed keys the store couldn't
    /// identify. A reason introduced by a newer version of the C library also reads as this one.
    ExternalChange,
    /// The store was resumed. Reads were turned away while it was suspended, and another process
    /// may have changed it in the meantime.
    Resumed,
    /// The store was overwritten with its copy in a backup.
    RestoredFromBackup,
    /// The store was closed, so every value now reads as missing. This is the last batch a
    /// listener is given.
    Closed,
}

impl WholeStoreReason {
    /// Whether the reason is a change from outside `mhkv`: [`WholeStoreReason::ExternalChange`]
    /// and [`WholeStoreReason::Resumed`].
    pub const fn is_external(self) -> bool {
        matches!(self, Self::ExternalChange | Self::Resumed)
    }

    const fn from_raw(reason: i32) -> Self {
        match reason {
            raw::MHKV_WHOLE_STORE_REASON_RESUMED => Self::Resumed,
            raw::MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP => Self::RestoredFromBackup,
            raw::MHKV_WHOLE_STORE_REASON_CLOSED => Self::Closed,
            _ => Self::ExternalChange,
        }
    }
}

/// One change to a [`Store`]: what one operation set or removed here, what another process set
/// or removed, or a change that may have touched any key.
///
/// [`ChangeBatch::kind`] says which of these it is:
///
/// ```
/// use mhkv::{ChangeKind, Store, WholeStoreReason};
///
/// # let store = Store::open_temporary()?;
/// let subscription = store.subscribe(|batch| match batch.kind() {
///     ChangeKind::LocalKeys(keys) => println!("changed here: {keys:?}"),
///     ChangeKind::ExternalKeys(keys) => println!("changed elsewhere: {keys:?}"),
///     ChangeKind::WholeStore(WholeStoreReason::Closed) => println!("closed"),
///     ChangeKind::WholeStore(reason) => println!("anything may have changed: {reason:?}"),
/// });
/// # Ok::<(), mhkv::Error>(())
/// ```
///
/// A batch is only ever one kind of change. An operation that notices another process's changes
/// before making its own is reported as two batches: the external one first, and then its own.
///
/// All keys are copied out before the C callback returns, so a `ChangeBatch` can be kept,
/// cloned, or sent to another thread freely.
#[derive(Clone)]
pub struct ChangeBatch {
    store: Store,
    kind: ChangeKind,
}

impl ChangeBatch {
    pub(crate) const fn new(store: Store, kind: ChangeKind) -> Self {
        Self { store, kind }
    }

    /// What changed.
    pub const fn kind(&self) -> &ChangeKind {
        &self.kind
    }

    /// The keys that were written or removed, here or by another process, each at most once, in
    /// the order they first changed.
    ///
    /// It is empty for a [`ChangeKind::WholeStore`] change, since any key may have changed. To ask
    /// about one key, use [`ChangeBatch::has_change_candidate`], which counts those as well.
    pub fn keys(&self) -> &[String] {
        self.kind.keys()
    }

    /// Whether the change came from another process or another copy of MMKV in this process.
    ///
    /// Resuming a store counts, since another process may have changed it in the meantime.
    pub const fn is_external(&self) -> bool {
        self.kind.is_external()
    }

    /// Whether this batch may have changed the value of `key`: it names `key`, or it is a
    /// whole-store change.
    ///
    /// Accepts `&str`, `String`, or any typed key.
    pub fn has_change_candidate(&self, key: impl AsKeyName) -> bool {
        let key = key.as_key_name();
        self.kind.has_change_candidate(|candidate| candidate == key)
    }

    /// Whether this batch may have changed the value of `prefix` or of any key under it separated
    /// by `"."`: it names such a key, or it is a whole-store change.
    ///
    /// Which keys are under `prefix` is as for [`Store::subscribe_under`]. An empty `prefix` has
    /// every key under it.
    pub fn has_change_candidates_under(&self, prefix: &str) -> bool {
        self.has_change_candidates_under_with_separator(prefix, ".")
    }

    /// Like [`ChangeBatch::has_change_candidates_under`], with a custom `separator`.
    pub fn has_change_candidates_under_with_separator(
        &self,
        prefix: &str,
        separator: &str,
    ) -> bool {
        self.kind.has_change_candidate(|key| {
            if prefix.is_empty() {
                return true;
            }
            let Some(rest) = key.strip_prefix(prefix) else {
                return false;
            };
            // A key that ends with the separator names no part of `prefix`.
            rest.is_empty() || (rest.len() > separator.len() && rest.starts_with(separator))
        })
    }

    /// Returns a reference to the [`Store`] that produced this batch.
    pub const fn store(&self) -> &Store {
        &self.store
    }

    /// Reads a value from the store by string key.
    pub fn get<V: ReadValue>(&self, key: &str) -> Option<V> {
        self.store.get(key)
    }

    /// Reads a value from the store using a typed key.
    pub fn get_key<K: ReadableKey>(&self, key: &K) -> K::Output {
        self.store.get_key(key)
    }

    /// Reads and decodes a value from the store using a [`Converter`].
    pub fn get_converted<T, C: Converter<T>>(
        &self,
        key: &str,
        converter: &C,
    ) -> Result<Option<T>, C::Error> {
        self.store.get_converted(key, converter)
    }
}

impl fmt::Debug for ChangeBatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ChangeBatch")
            .field("kind", &self.kind)
            .finish()
    }
}

// Callback trampoline machinery

pub(crate) struct ChangeCallbackContext {
    pub(crate) store: Store,
    pub(crate) callback: Box<dyn Fn(ChangeBatch) + Send + Sync>,
    pub(crate) on_release: Option<Box<dyn FnOnce() + Send>>,
}

impl Drop for ChangeCallbackContext {
    fn drop(&mut self) {
        if let Some(f) = self.on_release.take() {
            f();
        }
    }
}

pub(crate) extern "C" fn change_trampoline(
    context: *mut c_void,
    batch_ptr: *const raw::mhkv_change_batch,
) {
    catch_callback_panic(|| {
        if context.is_null() || batch_ptr.is_null() {
            return;
        }
        // SAFETY: `context` points to a live `ChangeCallbackContext` until `release_context` runs.
        let ctx = unsafe { &*(context as *const ChangeCallbackContext) };
        // SAFETY: `batch_ptr` is valid for the duration of this callback.
        let raw_batch = unsafe { &*batch_ptr };

        let mut keys = Vec::with_capacity(raw_batch.key_count);
        if !raw_batch.keys.is_null() && raw_batch.key_count > 0 {
            // SAFETY: `raw_batch.keys` points to `raw_batch.key_count` NUL-terminated C strings.
            let slice = unsafe { std::slice::from_raw_parts(raw_batch.keys, raw_batch.key_count) };
            for &key_ptr in slice {
                keys.push(unsafe { cstr_to_cow(key_ptr) }.into_owned());
            }
        }

        let kind = ChangeKind::from_raw(raw_batch.kind, raw_batch.whole_store_reason, keys);
        (ctx.callback)(ChangeBatch::new(ctx.store.clone(), kind));
    });
}

pub(crate) extern "C" fn release_context<T>(context: *mut c_void) {
    catch_callback_panic(|| {
        if !context.is_null() {
            // SAFETY: `context` was allocated with `Box::into_raw` and MMKV guarantees `release`
            // runs once after no callback invocation can still be running.
            unsafe { drop(Box::from_raw(context.cast::<T>())) };
        }
    });
}

// Shared notification channel backing both `Changes` and `Values<T>`

trait PendingBuffer {
    type Item;
    fn take_item(&mut self) -> Option<Self::Item>;
}

struct ChannelState<B> {
    buffer: B,
    closed: bool,
    #[cfg(feature = "stream")]
    waker: Option<std::task::Waker>,
}

struct NotifyChannel<B> {
    state: Mutex<ChannelState<B>>,
    condvar: Condvar,
}

impl<B: PendingBuffer> NotifyChannel<B> {
    fn new(buffer: B, closed: bool) -> Self {
        Self {
            state: Mutex::new(ChannelState {
                buffer,
                closed,
                #[cfg(feature = "stream")]
                waker: None,
            }),
            condvar: Condvar::new(),
        }
    }

    fn update_and_notify(&self, f: impl FnOnce(&mut ChannelState<B>)) {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut st);
        #[cfg(feature = "stream")]
        let waker = st.waker.take();
        drop(st);
        self.condvar.notify_all();
        #[cfg(feature = "stream")]
        if let Some(w) = waker {
            w.wake();
        }
    }

    fn mark_closed(&self) {
        self.update_and_notify(|st| st.closed = true);
    }

    fn try_next(&self) -> Option<B::Item> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        st.buffer.take_item()
    }

    fn recv_timeout(&self, timeout: Duration) -> Option<B::Item> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(item) = st.buffer.take_item() {
                return Some(item);
            }
            if st.closed {
                return None;
            }
            let (guard, result) = self
                .condvar
                .wait_timeout(st, timeout)
                .unwrap_or_else(|e| e.into_inner());
            st = guard;
            if result.timed_out() {
                return st.buffer.take_item();
            }
        }
    }

    fn next_blocking(&self) -> Option<B::Item> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(item) = st.buffer.take_item() {
                return Some(item);
            }
            if st.closed {
                return None;
            }
            st = self.condvar.wait(st).unwrap_or_else(|e| e.into_inner());
        }
    }

    #[cfg(feature = "stream")]
    fn poll_next(&self, cx: &mut std::task::Context<'_>) -> std::task::Poll<Option<B::Item>> {
        let mut st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(item) = st.buffer.take_item() {
            return std::task::Poll::Ready(Some(item));
        }
        if st.closed {
            return std::task::Poll::Ready(None);
        }
        st.waker = Some(cx.waker().clone());
        std::task::Poll::Pending
    }
}

/// The keys of a waiting batch, each once, in the order they first changed.
#[derive(Default)]
struct PendingKeys {
    list: Vec<String>,
    seen: HashSet<String>,
}

impl PendingKeys {
    /// Adds the keys that are not here yet, and says whether these are the first.
    fn add(&mut self, keys: Vec<String>) -> bool {
        let was_empty = self.list.is_empty();
        for key in keys {
            if !self.seen.contains(&key) {
                self.seen.insert(key.clone());
                self.list.push(key);
            }
        }
        was_empty && !self.list.is_empty()
    }

    fn take(&mut self) -> Vec<String> {
        std::mem::take(self).list
    }
}

#[derive(Clone, Copy, PartialEq)]
enum PendingBatch {
    LocalKeys,
    ExternalKeys,
    WholeStore(WholeStoreReason),
}

/// Changes waiting to be delivered, merged by kind so that at most one batch of each waits, by
/// the rules of the Swift package's `ChangeQueue`.
///
/// A whole-store change waits once for each reason, and takes the place of waiting external keys,
/// since it already says any key may have changed. Local keys are never dropped. The batches keep
/// the order in which the first of each was added.
#[derive(Default)]
struct ChangeQueue {
    batches: VecDeque<PendingBatch>,
    local_keys: PendingKeys,
    external_keys: PendingKeys,
}

impl ChangeQueue {
    fn push(&mut self, kind: ChangeKind) {
        match kind {
            ChangeKind::LocalKeys(keys) => {
                if self.local_keys.add(keys) {
                    self.batches.push_back(PendingBatch::LocalKeys);
                }
            }
            ChangeKind::ExternalKeys(keys) => {
                let has_whole_store = self
                    .batches
                    .iter()
                    .any(|batch| matches!(batch, PendingBatch::WholeStore(_)));
                if !has_whole_store && self.external_keys.add(keys) {
                    self.batches.push_back(PendingBatch::ExternalKeys);
                }
            }
            ChangeKind::WholeStore(reason) => {
                let batch = PendingBatch::WholeStore(reason);
                if self.batches.contains(&batch) {
                    return;
                }
                self.batches
                    .retain(|batch| *batch != PendingBatch::ExternalKeys);
                self.external_keys.take();
                self.batches.push_back(batch);
            }
        }
    }

    /// Removes and returns the batch that has waited longest.
    fn pop(&mut self) -> Option<ChangeKind> {
        Some(match self.batches.pop_front()? {
            PendingBatch::LocalKeys => ChangeKind::LocalKeys(self.local_keys.take()),
            PendingBatch::ExternalKeys => ChangeKind::ExternalKeys(self.external_keys.take()),
            PendingBatch::WholeStore(reason) => ChangeKind::WholeStore(reason),
        })
    }
}

struct PendingChanges {
    store: Store,
    queue: ChangeQueue,
}

impl PendingBuffer for PendingChanges {
    type Item = ChangeBatch;

    fn take_item(&mut self) -> Option<ChangeBatch> {
        let kind = self.queue.pop()?;
        Some(ChangeBatch::new(self.store.clone(), kind))
    }
}

struct PendingValue<T>(Option<T>);

impl<T> PendingBuffer for PendingValue<T> {
    type Item = T;

    fn take_item(&mut self) -> Option<T> {
        self.0.take()
    }
}

/// An iterator (and `futures_core::Stream` with the `stream` feature) of [`ChangeBatch`]es.
///
/// Iteration ends when the store is closed, after a last batch for
/// [`WholeStoreReason::Closed`]. Dropping `Changes` cancels its underlying subscription.
///
/// # Falling behind
///
/// A consumer that falls behind misses no key, but receives the batches that are waiting merged
/// by kind: one [`ChangeKind::LocalKeys`] batch with every local key, one
/// [`ChangeKind::ExternalKeys`] batch with every external key, each key once and in the order it
/// first changed, and one [`ChangeKind::WholeStore`] batch for each reason. A waiting whole-store
/// batch takes the place of waiting external keys, since it already says any key may have changed.
/// Local keys are always delivered. The merged batches arrive in the order the first of each did.
pub struct Changes {
    channel: Arc<NotifyChannel<PendingChanges>>,
    _subscription: Subscription,
}

impl Changes {
    pub(crate) fn new(store: Store) -> Self {
        let already_closed = store.is_closed();
        let channel = Arc::new(NotifyChannel::new(
            PendingChanges {
                store: store.clone(),
                queue: ChangeQueue::default(),
            },
            already_closed,
        ));
        let ch_cb = Arc::clone(&channel);
        let ch_rel = Arc::clone(&channel);
        let sub = store.subscribe_with_release(
            move |batch| ch_cb.update_and_notify(|st| st.buffer.queue.push(batch.kind)),
            move || ch_rel.mark_closed(),
        );
        Self {
            channel,
            _subscription: sub,
        }
    }

    /// Returns the next pending batch without blocking, if one is ready.
    pub fn try_next(&mut self) -> Option<ChangeBatch> {
        self.channel.try_next()
    }

    /// Waits up to `timeout` for the next batch, returning `None` on timeout or store close.
    pub fn recv_timeout(&mut self, timeout: Duration) -> Option<ChangeBatch> {
        self.channel.recv_timeout(timeout)
    }
}

impl Iterator for Changes {
    type Item = ChangeBatch;

    fn next(&mut self) -> Option<Self::Item> {
        self.channel.next_blocking()
    }
}

#[cfg(feature = "stream")]
impl futures_core::Stream for Changes {
    type Item = ChangeBatch;

    fn poll_next(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.channel.poll_next(cx)
    }
}

/// An iterator (and `futures_core::Stream` with the `stream` feature) of a key's values.
///
/// Delivers the current value immediately (unless the store is suspended or closed), and then
/// delivers updated values as the key changes. A consumer that falls behind skips to the newest
/// value. Iteration ends when the store is closed, and dropping `Values` cancels its underlying
/// subscription.
pub struct Values<T> {
    channel: Arc<NotifyChannel<PendingValue<T>>>,
    _subscription: Subscription,
}

impl<T: Send + 'static> Values<T> {
    pub(crate) fn new<R>(store: &Store, key: &str, read: R) -> Self
    where
        R: Fn(&Store) -> T + Send + Sync + 'static,
    {
        let already_closed = store.is_closed();
        let initial = (!already_closed && !store.is_suspended()).then(|| read(store));
        let channel = Arc::new(NotifyChannel::new(PendingValue(initial), already_closed));
        let ch_cb = Arc::clone(&channel);
        let ch_rel = Arc::clone(&channel);
        let sub = store.subscribe_key_with_release(
            key,
            move |batch| {
                let s = batch.store();
                if !s.is_closed() && !s.is_suspended() {
                    let val = read(s);
                    ch_cb.update_and_notify(|st| st.buffer.0 = Some(val));
                }
            },
            move || ch_rel.mark_closed(),
        );
        Self {
            channel,
            _subscription: sub,
        }
    }

    /// Returns the newest pending value without blocking, if one is ready.
    pub fn try_next(&mut self) -> Option<T> {
        self.channel.try_next()
    }

    /// Waits up to `timeout` for the next value, returning `None` on timeout or store close.
    pub fn recv_timeout(&mut self, timeout: Duration) -> Option<T> {
        self.channel.recv_timeout(timeout)
    }
}

impl<T> Iterator for Values<T> {
    type Item = T;

    fn next(&mut self) -> Option<Self::Item> {
        self.channel.next_blocking()
    }
}

#[cfg(feature = "stream")]
impl<T: Unpin> futures_core::Stream for Values<T> {
    type Item = T;

    fn poll_next(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.channel.poll_next(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(names: &[&str]) -> Vec<String> {
        names.iter().map(ToString::to_string).collect()
    }

    fn local(names: &[&str]) -> ChangeKind {
        ChangeKind::LocalKeys(keys(names))
    }

    fn external(names: &[&str]) -> ChangeKind {
        ChangeKind::ExternalKeys(keys(names))
    }

    const fn whole(reason: WholeStoreReason) -> ChangeKind {
        ChangeKind::WholeStore(reason)
    }

    fn merged(kinds: impl IntoIterator<Item = ChangeKind>) -> Vec<ChangeKind> {
        let mut queue = ChangeQueue::default();
        for kind in kinds {
            queue.push(kind);
        }
        std::iter::from_fn(|| queue.pop()).collect()
    }

    #[test]
    fn waiting_keys_merge_by_kind_in_the_order_they_first_changed() {
        assert_eq!(
            merged([
                external(&["x", "y"]),
                local(&["b", "a"]),
                external(&["z", "x"]),
                local(&["a", "c", "b"]),
            ]),
            [external(&["x", "y", "z"]), local(&["b", "a", "c"])]
        );
    }

    #[test]
    fn a_whole_store_change_replaces_external_keys_and_keeps_local_ones() {
        use WholeStoreReason::{Closed, ExternalChange, Resumed};
        assert_eq!(
            merged([
                external(&["x"]),
                local(&["a"]),
                whole(Resumed),
                external(&["y"]),
                whole(ExternalChange),
                whole(Resumed),
                local(&["b"]),
                whole(Closed),
            ]),
            [
                local(&["a", "b"]),
                whole(Resumed),
                whole(ExternalChange),
                whole(Closed),
            ]
        );
    }

    #[test]
    fn a_batch_that_was_taken_is_not_merged_into() {
        let mut queue = ChangeQueue::default();
        queue.push(local(&["a"]));
        queue.push(external(&["x"]));
        assert_eq!(queue.pop(), Some(local(&["a"])));
        queue.push(local(&["a"]));
        assert_eq!(queue.pop(), Some(external(&["x"])));
        queue.push(external(&["x"]));
        assert_eq!(queue.pop(), Some(local(&["a"])));
        assert_eq!(queue.pop(), Some(external(&["x"])));
        assert_eq!(queue.pop(), None);

        queue.push(local(&[]));
        assert_eq!(queue.pop(), None);
    }

    #[test]
    fn unknown_kinds_and_reasons_read_as_an_external_change() {
        let unknown = whole(WholeStoreReason::ExternalChange);
        assert_eq!(
            ChangeKind::from_raw(raw::MHKV_CHANGE_WHOLE_STORE, 99, vec![]),
            unknown
        );
        assert_eq!(ChangeKind::from_raw(99, 0, vec![]), unknown);
        assert!(unknown.is_external());
    }

    #[test]
    fn candidates_follow_the_keys_and_the_separator() {
        let store = Store::open_temporary().unwrap();
        for kind in [local(&["settings.theme"]), external(&["settings.theme"])] {
            let batch = ChangeBatch::new(store.clone(), kind);
            assert!(batch.has_change_candidate("settings.theme"));
            assert!(batch.has_change_candidate(crate::Key::<String>::new("settings.theme")));
            assert!(!batch.has_change_candidate("settings"));
            assert!(batch.has_change_candidates_under("settings"));
            assert!(batch.has_change_candidates_under("settings.theme"));
            assert!(batch.has_change_candidates_under(""));
            assert!(!batch.has_change_candidates_under("settings."));
            assert!(!batch.has_change_candidates_under("sett"));
            assert!(!batch.has_change_candidates_under_with_separator("settings", "/"));
            assert!(batch.has_change_candidates_under_with_separator("settings", ""));
        }
        let batch = ChangeBatch::new(store.clone(), local(&["settings."]));
        assert!(!batch.has_change_candidates_under("settings"));
        assert!(batch.has_change_candidates_under("settings."));

        let batch = ChangeBatch::new(store.clone(), whole(WholeStoreReason::Closed));
        assert!(batch.has_change_candidate("anything"));
        assert!(batch.has_change_candidates_under_with_separator("anything", "/"));
        store.close().unwrap();
    }
}
