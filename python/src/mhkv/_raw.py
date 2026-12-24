"""The raw layer: `mhkv.h`, name for name.

Every function, constant and type of the header is here under the header's own name, and the
header documents each of them. `tests/test_raw_parity.py` fails when the two disagree. Nothing
here is public: the rest of the package is what users write against.

Conventions, which are the header's:

- A string is passed as NUL-terminated UTF-8, which is `bytes` for a `c_char_p`. `c_string`
  makes one from a `str`, and refuses a string that contains U+0000.
- A handle is a pointer to an opaque type, which is a `c_void_p`: an `int`, or `None` for NULL.
- A value of no fixed size is copied into a buffer the caller owns. `read_sized` and
  `read_packed` make the read, and make it again with the size that was reported.
- A list of strings is packed: `pack_strings` and `unpack_strings`.
"""

from __future__ import annotations

import ctypes
import sys
from collections.abc import Callable, Iterable
from ctypes import (
    CFUNCTYPE,
    POINTER,
    c_bool,
    c_char_p,
    c_double,
    c_float,
    c_int32,
    c_int64,
    c_size_t,
    c_uint32,
    c_uint64,
    c_void_p,
)
from pathlib import Path
from typing import Any

# MARK: - Version

MHKV_ABI_VERSION = 3

# MARK: - Status

mhkv_status = c_int32
MHKV_OK = 0
MHKV_OPEN_FAILED = 1
MHKV_INVALID_ENCRYPTION_KEY = 2
MHKV_REKEY_FAILED = 3
MHKV_STORE_IS_OPEN = 4
MHKV_STORES_ARE_OPEN = 5
MHKV_DIRECTORY_UNREADABLE = 6
MHKV_STORE_IS_SUSPENDED = 7
MHKV_INVALID_ARGUMENT = 8
MHKV_BACKUP_FAILED = 9
MHKV_RESTORE_FAILED = 10
MHKV_STORES_NOT_BACKED_UP = 11
MHKV_STORES_NOT_RESTORED = 12
MHKV_BACKUP_INVALID = 13
MHKV_BACKUP_IS_STORE_DIRECTORY = 14
MHKV_WRITE_FAILED = 15
MHKV_APP_GROUP_CONTAINER_UNAVAILABLE = 16
MHKV_DISABLE_EXPIRY_FAILED = 17
MHKV_UNKNOWN_ERROR = 18
MHKV_STORE_IS_CLOSED = 19
MHKV_WRONG_ENCRYPTION_KEY = 20
MHKV_SYNC_FAILED = 21

# MARK: - Expiry

mhkv_expiry = c_uint64
MHKV_EXPIRY_DEFAULT = 0

# MARK: - External Changes

mhkv_external_changes = c_uint64
MHKV_EXTERNAL_CHANGES_DEFAULT = 0

# MARK: - Configuration

mhkv_mode = c_int32
MHKV_MODE_SINGLE_PROCESS = 0
MHKV_MODE_MULTI_PROCESS = 1

mhkv_encryption = c_int32
MHKV_ENCRYPTION_NONE = 0
MHKV_ENCRYPTION_AES128 = 1
MHKV_ENCRYPTION_AES256 = 2

mhkv_recovery = c_int32
MHKV_RECOVERY_DISCARD = 0
MHKV_RECOVERY_RECOVER = 1

mhkv_file_protection = c_int32
MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION = 0
MHKV_FILE_PROTECTION_NONE = 1
MHKV_FILE_PROTECTION_UNCHANGED = 2

# MARK: - Logging

mhkv_log_level = c_int32
MHKV_LOG_INFO = 1
MHKV_LOG_WARNING = 2
MHKV_LOG_ERROR = 3
MHKV_LOG_NONE = 4

# MARK: - Integrity Failures

mhkv_integrity_failure_kind = c_int32
MHKV_INTEGRITY_FAILURE_CHECKSUM = 0
MHKV_INTEGRITY_FAILURE_FILE_LENGTH = 1
MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY = 2

# MARK: - Handles

# The header only ever passes these by pointer, and that pointer is what each name stands for
# here. Nothing can be read through one.
mhkv_configuration = c_void_p
mhkv_store = c_void_p
mhkv_subscription = c_void_p

# MARK: - Changes

MHKV_CHANGE_LOCAL_KEYS = 0
MHKV_CHANGE_EXTERNAL_KEYS = 1
MHKV_CHANGE_WHOLE_STORE = 2

MHKV_WHOLE_STORE_REASON_NONE = -1
MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE = 0
MHKV_WHOLE_STORE_REASON_RESUMED = 1
MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP = 2
MHKV_WHOLE_STORE_REASON_CLOSED = 3


class mhkv_change_batch(ctypes.Structure):  # noqa: N801
    """One change to a store. Only read through the pointer a callback is given."""

    _fields_ = [
        ("kind", c_uint32),
        ("whole_store_reason", c_int32),
        ("is_external", c_bool),
        ("keys", POINTER(c_char_p)),
        ("key_count", c_size_t),
    ]


# MARK: - Callbacks

mhkv_locked_callback = CFUNCTYPE(None, c_void_p, mhkv_store)
mhkv_change_callback = CFUNCTYPE(None, c_void_p, POINTER(mhkv_change_batch))
mhkv_context_release = CFUNCTYPE(None, c_void_p)
mhkv_log_callback = CFUNCTYPE(None, c_void_p, mhkv_log_level, c_char_p, c_char_p, c_char_p, c_int32)
mhkv_integrity_failure_callback = CFUNCTYPE(None, c_void_p, c_char_p, mhkv_integrity_failure_kind)

# MARK: - The library


_NAME = "libmhkv.dylib" if sys.platform == "darwin" else "libmhkv.so"

try:
    # `CDLL` gives up the interpreter lock for the length of each call, and a callback takes
    # it back before it runs.
    lib = ctypes.CDLL(str(Path(__file__).parent / "_lib" / _NAME))
except OSError as error:
    raise ImportError(
        f"mhkv could not load its library: {error}. In a checkout, build it with "
        "`python hatch_build.py`."
    ) from error


def _bind(name: str, restype: Any, *argtypes: Any) -> Any:
    try:
        function = getattr(lib, name)
    except AttributeError as error:
        raise ImportError(
            f"The mhkv library has no function {name}, so it is older than this package."
        ) from error
    function.restype = restype
    function.argtypes = argtypes
    return function


_size_out = POINTER(c_size_t)
_bool_out = POINTER(c_bool)

# MARK: - Version

mhkv_abi_version = _bind("mhkv_abi_version", c_uint32)

# MARK: - Status

mhkv_status_message = _bind("mhkv_status_message", c_char_p, mhkv_status)

# MARK: - Expiry

mhkv_expiry_never = _bind("mhkv_expiry_never", mhkv_expiry)
mhkv_expiry_after = _bind("mhkv_expiry_after", mhkv_expiry, c_double)
mhkv_expiry_at = _bind("mhkv_expiry_at", mhkv_expiry, c_double)

# MARK: - External Changes

mhkv_external_changes_notifications_only = _bind(
    "mhkv_external_changes_notifications_only", mhkv_external_changes
)
mhkv_external_changes_polling = _bind(
    "mhkv_external_changes_polling", mhkv_external_changes, c_double, c_bool
)
mhkv_external_changes_manual = _bind("mhkv_external_changes_manual", mhkv_external_changes)

# MARK: - Configuration

mhkv_configuration_create = _bind(
    "mhkv_configuration_create", mhkv_configuration, c_char_p, mhkv_mode
)
mhkv_configuration_create_temporary = _bind(
    "mhkv_configuration_create_temporary", mhkv_configuration
)
mhkv_configuration_destroy = _bind("mhkv_configuration_destroy", None, mhkv_configuration)
mhkv_configuration_set_id = _bind("mhkv_configuration_set_id", None, mhkv_configuration, c_char_p)
mhkv_configuration_set_directory = _bind(
    "mhkv_configuration_set_directory", None, mhkv_configuration, c_char_p
)
mhkv_configuration_directory = _bind(
    "mhkv_configuration_directory",
    None,
    mhkv_configuration,
    c_void_p,
    c_size_t,
    _size_out,
)
mhkv_configuration_set_mode = _bind(
    "mhkv_configuration_set_mode", None, mhkv_configuration, mhkv_mode
)
mhkv_configuration_set_read_only = _bind(
    "mhkv_configuration_set_read_only", None, mhkv_configuration, c_bool
)
mhkv_configuration_set_encryption = _bind(
    "mhkv_configuration_set_encryption",
    None,
    mhkv_configuration,
    mhkv_encryption,
    c_void_p,
    c_size_t,
)
mhkv_configuration_set_expected_capacity = _bind(
    "mhkv_configuration_set_expected_capacity", None, mhkv_configuration, c_size_t
)
mhkv_configuration_set_opportunistic_compaction = _bind(
    "mhkv_configuration_set_opportunistic_compaction", None, mhkv_configuration, c_double
)
mhkv_configuration_set_recovery = _bind(
    "mhkv_configuration_set_recovery", None, mhkv_configuration, mhkv_recovery
)
mhkv_configuration_set_file_protection = _bind(
    "mhkv_configuration_set_file_protection",
    None,
    mhkv_configuration,
    mhkv_file_protection,
)
mhkv_configuration_set_compare_before_set = _bind(
    "mhkv_configuration_set_compare_before_set", None, mhkv_configuration, c_bool
)
mhkv_configuration_set_item_size_limit = _bind(
    "mhkv_configuration_set_item_size_limit", None, mhkv_configuration, c_size_t
)
mhkv_configuration_set_default_expiry = _bind(
    "mhkv_configuration_set_default_expiry",
    None,
    mhkv_configuration,
    mhkv_expiry,
)
mhkv_configuration_set_external_changes = _bind(
    "mhkv_configuration_set_external_changes",
    None,
    mhkv_configuration,
    mhkv_external_changes,
)

# MARK: - Stores

mhkv_store_open = _bind("mhkv_store_open", mhkv_status, mhkv_configuration, POINTER(mhkv_store))
mhkv_store_destroy = _bind("mhkv_store_destroy", None, mhkv_store)

# MARK: - Writes

mhkv_store_set_bool = _bind(
    "mhkv_store_set_bool", c_bool, mhkv_store, c_char_p, c_bool, mhkv_expiry
)
mhkv_store_set_int32 = _bind(
    "mhkv_store_set_int32", c_bool, mhkv_store, c_char_p, c_int32, mhkv_expiry
)
mhkv_store_set_uint32 = _bind(
    "mhkv_store_set_uint32", c_bool, mhkv_store, c_char_p, c_uint32, mhkv_expiry
)
mhkv_store_set_int64 = _bind(
    "mhkv_store_set_int64", c_bool, mhkv_store, c_char_p, c_int64, mhkv_expiry
)
mhkv_store_set_uint64 = _bind(
    "mhkv_store_set_uint64", c_bool, mhkv_store, c_char_p, c_uint64, mhkv_expiry
)
mhkv_store_set_float = _bind(
    "mhkv_store_set_float", c_bool, mhkv_store, c_char_p, c_float, mhkv_expiry
)
mhkv_store_set_double = _bind(
    "mhkv_store_set_double", c_bool, mhkv_store, c_char_p, c_double, mhkv_expiry
)
mhkv_store_set_string = _bind(
    "mhkv_store_set_string", c_bool, mhkv_store, c_char_p, c_char_p, mhkv_expiry
)
mhkv_store_set_bytes = _bind(
    "mhkv_store_set_bytes",
    c_bool,
    mhkv_store,
    c_char_p,
    c_void_p,
    c_size_t,
    mhkv_expiry,
)
mhkv_store_set_strings = _bind(
    "mhkv_store_set_strings",
    c_bool,
    mhkv_store,
    c_char_p,
    c_char_p,
    c_size_t,
    mhkv_expiry,
)

# MARK: - Reads

mhkv_store_get_bool = _bind("mhkv_store_get_bool", c_bool, mhkv_store, c_char_p, _bool_out)
mhkv_store_get_int32 = _bind("mhkv_store_get_int32", c_bool, mhkv_store, c_char_p, POINTER(c_int32))
mhkv_store_get_uint32 = _bind(
    "mhkv_store_get_uint32", c_bool, mhkv_store, c_char_p, POINTER(c_uint32)
)
mhkv_store_get_int64 = _bind("mhkv_store_get_int64", c_bool, mhkv_store, c_char_p, POINTER(c_int64))
mhkv_store_get_uint64 = _bind(
    "mhkv_store_get_uint64", c_bool, mhkv_store, c_char_p, POINTER(c_uint64)
)
mhkv_store_get_float = _bind("mhkv_store_get_float", c_bool, mhkv_store, c_char_p, POINTER(c_float))
mhkv_store_get_double = _bind(
    "mhkv_store_get_double", c_bool, mhkv_store, c_char_p, POINTER(c_double)
)
mhkv_store_value_size = _bind("mhkv_store_value_size", c_bool, mhkv_store, c_char_p, _size_out)
mhkv_store_get_string = _bind(
    "mhkv_store_get_string", c_bool, mhkv_store, c_char_p, c_void_p, c_size_t, _size_out
)
mhkv_store_get_bytes = _bind(
    "mhkv_store_get_bytes", c_bool, mhkv_store, c_char_p, c_void_p, c_size_t, _size_out
)
mhkv_store_get_strings = _bind(
    "mhkv_store_get_strings",
    c_bool,
    mhkv_store,
    c_char_p,
    c_void_p,
    c_size_t,
    _size_out,
    _size_out,
)

# MARK: - Keys

mhkv_store_contains = _bind("mhkv_store_contains", c_bool, mhkv_store, c_char_p)
mhkv_store_count = _bind("mhkv_store_count", c_size_t, mhkv_store)
mhkv_store_keys = _bind(
    "mhkv_store_keys", None, mhkv_store, c_void_p, c_size_t, _size_out, _size_out
)
mhkv_store_keys_under = _bind(
    "mhkv_store_keys_under",
    None,
    mhkv_store,
    c_char_p,
    c_char_p,
    c_void_p,
    c_size_t,
    _size_out,
    _size_out,
)

# MARK: - Removal

mhkv_store_remove = _bind("mhkv_store_remove", c_bool, mhkv_store, c_char_p)
mhkv_store_remove_many = _bind("mhkv_store_remove_many", None, mhkv_store, c_char_p, c_size_t)
mhkv_store_remove_under = _bind("mhkv_store_remove_under", None, mhkv_store, c_char_p, c_char_p)
mhkv_store_remove_all = _bind("mhkv_store_remove_all", None, mhkv_store, c_bool)
mhkv_store_import_all = _bind("mhkv_store_import_all", c_size_t, mhkv_store, mhkv_store)

# MARK: - Exclusive Access

mhkv_store_with_exclusive_lock = _bind(
    "mhkv_store_with_exclusive_lock",
    None,
    mhkv_store,
    c_void_p,
    mhkv_locked_callback,
)
mhkv_store_lock_exclusive = _bind("mhkv_store_lock_exclusive", c_bool, mhkv_store)
mhkv_store_unlock_exclusive = _bind("mhkv_store_unlock_exclusive", c_bool, mhkv_store)

# MARK: - Changes

mhkv_subscription_cancel = _bind("mhkv_subscription_cancel", None, mhkv_subscription)
mhkv_store_subscribe = _bind(
    "mhkv_store_subscribe",
    mhkv_subscription,
    mhkv_store,
    c_void_p,
    mhkv_change_callback,
    mhkv_context_release,
)
mhkv_change_batch_has_change_candidate = _bind(
    "mhkv_change_batch_has_change_candidate",
    c_bool,
    POINTER(mhkv_change_batch),
    c_char_p,
)
mhkv_change_batch_has_change_candidates_under = _bind(
    "mhkv_change_batch_has_change_candidates_under",
    c_bool,
    POINTER(mhkv_change_batch),
    c_char_p,
    c_char_p,
)
mhkv_store_subscribe_key = _bind(
    "mhkv_store_subscribe_key",
    mhkv_subscription,
    mhkv_store,
    c_char_p,
    c_void_p,
    mhkv_change_callback,
    mhkv_context_release,
)
mhkv_store_subscribe_under = _bind(
    "mhkv_store_subscribe_under",
    mhkv_subscription,
    mhkv_store,
    c_char_p,
    c_char_p,
    c_void_p,
    mhkv_change_callback,
    mhkv_context_release,
)
mhkv_store_check_for_external_changes = _bind(
    "mhkv_store_check_for_external_changes", None, mhkv_store
)

# MARK: - Suspension

mhkv_store_is_suspended = _bind("mhkv_store_is_suspended", c_bool, mhkv_store)
mhkv_store_suspend = _bind("mhkv_store_suspend", None, mhkv_store)
mhkv_store_resume = _bind("mhkv_store_resume", None, mhkv_store)

# MARK: - Closing

mhkv_store_is_closed = _bind("mhkv_store_is_closed", c_bool, mhkv_store)
mhkv_store_close = _bind("mhkv_store_close", None, mhkv_store)

# MARK: - Maintenance

mhkv_store_byte_size = _bind("mhkv_store_byte_size", c_size_t, mhkv_store)
mhkv_store_used_byte_size = _bind("mhkv_store_used_byte_size", c_size_t, mhkv_store)
mhkv_store_trim = _bind("mhkv_store_trim", None, mhkv_store)
mhkv_store_release_memory = _bind("mhkv_store_release_memory", None, mhkv_store)
mhkv_store_sync = _bind("mhkv_store_sync", mhkv_status, mhkv_store)
mhkv_store_is_expiry_enabled = _bind("mhkv_store_is_expiry_enabled", c_bool, mhkv_store)
mhkv_store_disable_expiry = _bind("mhkv_store_disable_expiry", mhkv_status, mhkv_store)
mhkv_store_rekey = _bind(
    "mhkv_store_rekey",
    mhkv_status,
    mhkv_store,
    mhkv_encryption,
    c_void_p,
    c_size_t,
)
mhkv_store_back_up = _bind("mhkv_store_back_up", mhkv_status, mhkv_store, c_char_p)
mhkv_store_restore = _bind("mhkv_store_restore", mhkv_status, mhkv_store, c_char_p, _bool_out)

# MARK: - Directories

mhkv_directory_contains_store = _bind("mhkv_directory_contains_store", c_bool, c_char_p, c_char_p)
mhkv_directory_is_store_valid = _bind("mhkv_directory_is_store_valid", c_bool, c_char_p, c_char_p)
mhkv_directory_remove_store = _bind(
    "mhkv_directory_remove_store", mhkv_status, c_char_p, c_char_p, _bool_out
)
mhkv_directory_remove_all_stores = _bind(
    "mhkv_directory_remove_all_stores", mhkv_status, c_char_p, _size_out
)
mhkv_directory_back_up_store = _bind(
    "mhkv_directory_back_up_store",
    mhkv_status,
    c_char_p,
    c_char_p,
    c_char_p,
    _bool_out,
)
mhkv_directory_back_up_all_stores = _bind(
    "mhkv_directory_back_up_all_stores", mhkv_status, c_char_p, c_char_p, _size_out
)
mhkv_directory_restore_store = _bind(
    "mhkv_directory_restore_store",
    mhkv_status,
    c_char_p,
    c_char_p,
    c_char_p,
    _bool_out,
)
mhkv_directory_restore_all_stores = _bind(
    "mhkv_directory_restore_all_stores", mhkv_status, c_char_p, c_char_p, _size_out
)

# MARK: - Logging

mhkv_log_minimum_level = _bind("mhkv_log_minimum_level", mhkv_log_level)
mhkv_log_set_minimum_level = _bind("mhkv_log_set_minimum_level", None, mhkv_log_level)
mhkv_log_set_handler = _bind(
    "mhkv_log_set_handler",
    None,
    c_void_p,
    mhkv_log_callback,
    mhkv_context_release,
)

# MARK: - Integrity Failures

mhkv_subscribe_to_integrity_failures = _bind(
    "mhkv_subscribe_to_integrity_failures",
    mhkv_subscription,
    c_void_p,
    mhkv_integrity_failure_callback,
    mhkv_context_release,
)

# The header asks a binding to refuse to load against a library of another version.
if mhkv_abi_version() != MHKV_ABI_VERSION:
    raise ImportError(
        f"The mhkv library has version {mhkv_abi_version()} of its interface, and "
        f"this package was written for version {MHKV_ABI_VERSION}."
    )

# MARK: - Conventions

#: The size of the buffer a read is first made with, which holds most values in one call.
FIRST_CAPACITY = 256


def c_string(text: str) -> bytes:
    """`text` as the header takes a string. The terminator is added by `ctypes`."""
    encoded = text.encode("utf-8")
    if b"\0" in encoded:
        raise ValueError(f"{text!r} contains U+0000, which a C string cannot hold.")
    return encoded


def read_sized(
    function: Callable[..., Any], *arguments: Any, terminated: bool = False, outs: int = 0
) -> bytes | None:
    """Makes a read of no fixed size, as "Buffers" in the header describes.

    `function` is called with `arguments`, and then a buffer, its capacity, and where to
    report the size of the value. It returns false when there is no value, which is `None`
    here. Nothing is copied into a buffer that is too small, so the read is made again with
    the size that was reported. Another thread or process can change the value in between,
    so the size of every read is checked, and not only the first.

    `terminated` is for a string, which is copied with a terminator its size does not count.
    `outs` is how many more sizes the function reports after the first, which are dropped.
    """
    size = c_size_t()
    extra = [ctypes.byref(c_size_t()) for _ in range(outs)]
    capacity = FIRST_CAPACITY
    while True:
        buffer = ctypes.create_string_buffer(capacity)
        # A function that returns nothing always has a value.
        if function(*arguments, buffer, capacity, ctypes.byref(size), *extra) is False:
            return None
        needed = size.value + terminated
        if needed <= capacity:
            return ctypes.string_at(buffer, size.value)
        capacity = needed


def read_packed(function: Callable[..., Any], *arguments: Any) -> list[str] | None:
    """Reads a packed list of strings, as `read_sized` reads a value. The function also
    reports the number of strings, which the list's size already says."""
    packed = read_sized(function, *arguments, outs=1)
    return None if packed is None else unpack_strings(packed)


def pack_strings(strings: Iterable[str]) -> bytes:
    """`strings` end to end, each followed by a NUL, which is how the header takes a list."""
    if isinstance(strings, str):
        raise TypeError("A list of strings was expected, and not one string.")
    packed = bytearray()
    for string in strings:
        if not isinstance(string, str):
            raise TypeError(f"A list of strings cannot hold {type(string).__name__!r}.")
        packed += c_string(string)
        packed.append(0)
    return bytes(packed)


def unpack_strings(packed: bytes) -> list[str]:
    """The strings of a packed list."""
    if not packed:
        return []
    # Each string ends with a NUL, so the split leaves an empty piece after the last.
    return [piece.decode("utf-8", "replace") for piece in packed.split(b"\0")[:-1]]
