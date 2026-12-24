//! Raw FFI bindings to `swift/Sources/CMHKV/include/mhkv.h`.
//!
//! Every constant, type, and function declared in `mhkv.h` is exposed here
//! under its exact C name. Most users should depend on the safe `mhkv` crate
//! instead of calling these functions directly.

#![allow(non_camel_case_types)]

use std::ffi::{c_char, c_double, c_float, c_void};

// MARK: - Version

/// The version of the C interface this crate was built against.
pub const MHKV_ABI_VERSION: u32 = 3;

// MARK: - Status

/// Whether a function succeeded, and why not if it did not.
pub type mhkv_status = i32;

pub const MHKV_OK: mhkv_status = 0;
pub const MHKV_OPEN_FAILED: mhkv_status = 1;
pub const MHKV_INVALID_ENCRYPTION_KEY: mhkv_status = 2;
pub const MHKV_REKEY_FAILED: mhkv_status = 3;
pub const MHKV_STORE_IS_OPEN: mhkv_status = 4;
pub const MHKV_STORES_ARE_OPEN: mhkv_status = 5;
pub const MHKV_DIRECTORY_UNREADABLE: mhkv_status = 6;
pub const MHKV_STORE_IS_SUSPENDED: mhkv_status = 7;
pub const MHKV_INVALID_ARGUMENT: mhkv_status = 8;
pub const MHKV_BACKUP_FAILED: mhkv_status = 9;
pub const MHKV_RESTORE_FAILED: mhkv_status = 10;
pub const MHKV_STORES_NOT_BACKED_UP: mhkv_status = 11;
pub const MHKV_STORES_NOT_RESTORED: mhkv_status = 12;
pub const MHKV_BACKUP_INVALID: mhkv_status = 13;
pub const MHKV_BACKUP_IS_STORE_DIRECTORY: mhkv_status = 14;
pub const MHKV_WRITE_FAILED: mhkv_status = 15;
pub const MHKV_APP_GROUP_CONTAINER_UNAVAILABLE: mhkv_status = 16;
pub const MHKV_DISABLE_EXPIRY_FAILED: mhkv_status = 17;
pub const MHKV_UNKNOWN_ERROR: mhkv_status = 18;
pub const MHKV_STORE_IS_CLOSED: mhkv_status = 19;
pub const MHKV_WRONG_ENCRYPTION_KEY: mhkv_status = 20;
pub const MHKV_SYNC_FAILED: mhkv_status = 21;

// MARK: - Expiry

/// How long a store keeps a value.
pub type mhkv_expiry = u64;

/// The expiry of the store that is written to.
pub const MHKV_EXPIRY_DEFAULT: mhkv_expiry = 0;

// MARK: - External Changes

/// How a multi-process store watches for changes made by another process or copy of MMKV.
pub type mhkv_external_changes = u64;

/// Cross-process notifications, plus polling at the default interval for other writers.
pub const MHKV_EXTERNAL_CHANGES_DEFAULT: mhkv_external_changes = 0;

// MARK: - Configuration

/// Whether anything other than this copy of MMKV may have a store's files open.
pub type mhkv_mode = i32;

pub const MHKV_MODE_SINGLE_PROCESS: mhkv_mode = 0;
pub const MHKV_MODE_MULTI_PROCESS: mhkv_mode = 1;

/// The cipher a store's contents are encrypted with.
pub type mhkv_encryption = i32;

pub const MHKV_ENCRYPTION_NONE: mhkv_encryption = 0;
pub const MHKV_ENCRYPTION_AES128: mhkv_encryption = 1;
pub const MHKV_ENCRYPTION_AES256: mhkv_encryption = 2;

/// What to do when a store's file fails its integrity check.
pub type mhkv_recovery = i32;

pub const MHKV_RECOVERY_DISCARD: mhkv_recovery = 0;
pub const MHKV_RECOVERY_RECOVER: mhkv_recovery = 1;

/// The data protection a store's files are given on Apple platforms.
pub type mhkv_file_protection = i32;

pub const MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION: mhkv_file_protection = 0;
pub const MHKV_FILE_PROTECTION_NONE: mhkv_file_protection = 1;
pub const MHKV_FILE_PROTECTION_UNCHANGED: mhkv_file_protection = 2;

/// Opaque configuration handle.
#[repr(C)]
pub struct mhkv_configuration {
    _private: [u8; 0],
}

// MARK: - Stores

/// Opaque open store handle.
#[repr(C)]
pub struct mhkv_store {
    _private: [u8; 0],
}

// MARK: - Exclusive Access

/// Callback invoked with exclusive access to a store.
pub type mhkv_locked_callback = extern "C" fn(context: *mut c_void, store: *mut mhkv_store);

// MARK: - Changes

/// One operation set or removed the batch's keys through this package, in this process.
pub const MHKV_CHANGE_LOCAL_KEYS: u32 = 0;
/// Another process, or another copy of MMKV in this process, set or removed the batch's keys.
pub const MHKV_CHANGE_EXTERNAL_KEYS: u32 = 1;
/// Any key may read differently, and `whole_store_reason` says why.
pub const MHKV_CHANGE_WHOLE_STORE: u32 = 2;

pub const MHKV_WHOLE_STORE_REASON_NONE: i32 = -1;
pub const MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE: i32 = 0;
pub const MHKV_WHOLE_STORE_REASON_RESUMED: i32 = 1;
pub const MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP: i32 = 2;
pub const MHKV_WHOLE_STORE_REASON_CLOSED: i32 = 3;

/// One change to a store.
#[repr(C)]
pub struct mhkv_change_batch {
    pub kind: u32,
    pub whole_store_reason: i32,
    pub is_external: bool,
    pub keys: *const *const c_char,
    pub key_count: usize,
}

/// Callback invoked with a change batch.
pub type mhkv_change_callback =
    extern "C" fn(context: *mut c_void, batch: *const mhkv_change_batch);

/// Called once with a callback's context when the callback will not be called again.
pub type mhkv_context_release = extern "C" fn(context: *mut c_void);

/// Opaque subscription handle.
#[repr(C)]
pub struct mhkv_subscription {
    _private: [u8; 0],
}

// MARK: - Logging

/// Log severity level.
pub type mhkv_log_level = i32;

pub const MHKV_LOG_INFO: mhkv_log_level = 1;
pub const MHKV_LOG_WARNING: mhkv_log_level = 2;
pub const MHKV_LOG_ERROR: mhkv_log_level = 3;
pub const MHKV_LOG_NONE: mhkv_log_level = 4;

/// Callback invoked with a log message from MMKV.
pub type mhkv_log_callback = extern "C" fn(
    context: *mut c_void,
    level: mhkv_log_level,
    text: *const c_char,
    file: *const c_char,
    function: *const c_char,
    line: i32,
);

// MARK: - Integrity Failures

/// The check a store's file failed as it was loaded.
pub type mhkv_integrity_failure_kind = i32;

pub const MHKV_INTEGRITY_FAILURE_CHECKSUM: mhkv_integrity_failure_kind = 0;
pub const MHKV_INTEGRITY_FAILURE_FILE_LENGTH: mhkv_integrity_failure_kind = 1;
pub const MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY: mhkv_integrity_failure_kind = 2;

/// Callback invoked when a store file fails an integrity check.
pub type mhkv_integrity_failure_callback =
    extern "C" fn(context: *mut c_void, id: *const c_char, kind: mhkv_integrity_failure_kind);

extern "C" {
    // Version
    pub fn mhkv_abi_version() -> u32;

    // Status
    pub fn mhkv_status_message(status: mhkv_status) -> *const c_char;

    // Expiry
    pub fn mhkv_expiry_never() -> mhkv_expiry;
    pub fn mhkv_expiry_after(seconds: c_double) -> mhkv_expiry;
    pub fn mhkv_expiry_at(seconds_since_1970: c_double) -> mhkv_expiry;

    // External Changes
    pub fn mhkv_external_changes_notifications_only() -> mhkv_external_changes;
    pub fn mhkv_external_changes_polling(
        interval_seconds: c_double,
        notifications: bool,
    ) -> mhkv_external_changes;
    pub fn mhkv_external_changes_manual() -> mhkv_external_changes;

    // Configuration
    pub fn mhkv_configuration_create(
        directory: *const c_char,
        mode: mhkv_mode,
    ) -> *mut mhkv_configuration;
    pub fn mhkv_configuration_create_temporary() -> *mut mhkv_configuration;
    pub fn mhkv_configuration_destroy(configuration: *mut mhkv_configuration);
    pub fn mhkv_configuration_set_id(configuration: *mut mhkv_configuration, id: *const c_char);
    pub fn mhkv_configuration_set_directory(
        configuration: *mut mhkv_configuration,
        directory: *const c_char,
    );
    pub fn mhkv_configuration_directory(
        configuration: *const mhkv_configuration,
        buffer: *mut c_char,
        capacity: usize,
        out_length: *mut usize,
    );
    pub fn mhkv_configuration_set_mode(configuration: *mut mhkv_configuration, mode: mhkv_mode);
    pub fn mhkv_configuration_set_read_only(
        configuration: *mut mhkv_configuration,
        read_only: bool,
    );
    pub fn mhkv_configuration_set_encryption(
        configuration: *mut mhkv_configuration,
        encryption: mhkv_encryption,
        key: *const c_void,
        key_count: usize,
    );
    pub fn mhkv_configuration_set_expected_capacity(
        configuration: *mut mhkv_configuration,
        bytes: usize,
    );
    pub fn mhkv_configuration_set_opportunistic_compaction(
        configuration: *mut mhkv_configuration,
        idle_seconds: c_double,
    );
    pub fn mhkv_configuration_set_recovery(
        configuration: *mut mhkv_configuration,
        recovery: mhkv_recovery,
    );
    pub fn mhkv_configuration_set_file_protection(
        configuration: *mut mhkv_configuration,
        protection: mhkv_file_protection,
    );
    pub fn mhkv_configuration_set_compare_before_set(
        configuration: *mut mhkv_configuration,
        enabled: bool,
    );
    pub fn mhkv_configuration_set_item_size_limit(
        configuration: *mut mhkv_configuration,
        bytes: usize,
    );
    pub fn mhkv_configuration_set_default_expiry(
        configuration: *mut mhkv_configuration,
        expiry: mhkv_expiry,
    );
    pub fn mhkv_configuration_set_external_changes(
        configuration: *mut mhkv_configuration,
        external_changes: mhkv_external_changes,
    );

    // Stores
    pub fn mhkv_store_open(
        configuration: *const mhkv_configuration,
        out_store: *mut *mut mhkv_store,
    ) -> mhkv_status;
    pub fn mhkv_store_destroy(store: *mut mhkv_store);

    // Writes
    pub fn mhkv_store_set_bool(
        store: *mut mhkv_store,
        key: *const c_char,
        value: bool,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_int32(
        store: *mut mhkv_store,
        key: *const c_char,
        value: i32,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_uint32(
        store: *mut mhkv_store,
        key: *const c_char,
        value: u32,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_int64(
        store: *mut mhkv_store,
        key: *const c_char,
        value: i64,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_uint64(
        store: *mut mhkv_store,
        key: *const c_char,
        value: u64,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_float(
        store: *mut mhkv_store,
        key: *const c_char,
        value: c_float,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_double(
        store: *mut mhkv_store,
        key: *const c_char,
        value: c_double,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_string(
        store: *mut mhkv_store,
        key: *const c_char,
        value: *const c_char,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_bytes(
        store: *mut mhkv_store,
        key: *const c_char,
        bytes: *const c_void,
        count: usize,
        expiry: mhkv_expiry,
    ) -> bool;
    pub fn mhkv_store_set_strings(
        store: *mut mhkv_store,
        key: *const c_char,
        values: *const c_char,
        size: usize,
        expiry: mhkv_expiry,
    ) -> bool;

    // Reads
    pub fn mhkv_store_get_bool(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut bool,
    ) -> bool;
    pub fn mhkv_store_get_int32(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut i32,
    ) -> bool;
    pub fn mhkv_store_get_uint32(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut u32,
    ) -> bool;
    pub fn mhkv_store_get_int64(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut i64,
    ) -> bool;
    pub fn mhkv_store_get_uint64(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut u64,
    ) -> bool;
    pub fn mhkv_store_get_float(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut c_float,
    ) -> bool;
    pub fn mhkv_store_get_double(
        store: *mut mhkv_store,
        key: *const c_char,
        out_value: *mut c_double,
    ) -> bool;
    pub fn mhkv_store_value_size(
        store: *mut mhkv_store,
        key: *const c_char,
        out_size: *mut usize,
    ) -> bool;
    pub fn mhkv_store_get_string(
        store: *mut mhkv_store,
        key: *const c_char,
        buffer: *mut c_char,
        capacity: usize,
        out_length: *mut usize,
    ) -> bool;
    pub fn mhkv_store_get_bytes(
        store: *mut mhkv_store,
        key: *const c_char,
        buffer: *mut c_void,
        capacity: usize,
        out_count: *mut usize,
    ) -> bool;
    pub fn mhkv_store_get_strings(
        store: *mut mhkv_store,
        key: *const c_char,
        buffer: *mut c_char,
        capacity: usize,
        out_size: *mut usize,
        out_count: *mut usize,
    ) -> bool;

    // Keys
    pub fn mhkv_store_contains(store: *mut mhkv_store, key: *const c_char) -> bool;
    pub fn mhkv_store_count(store: *mut mhkv_store) -> usize;
    pub fn mhkv_store_keys(
        store: *mut mhkv_store,
        buffer: *mut c_char,
        capacity: usize,
        out_size: *mut usize,
        out_count: *mut usize,
    );
    pub fn mhkv_store_keys_under(
        store: *mut mhkv_store,
        prefix: *const c_char,
        separator: *const c_char,
        buffer: *mut c_char,
        capacity: usize,
        out_size: *mut usize,
        out_count: *mut usize,
    );

    // Removal
    pub fn mhkv_store_remove(store: *mut mhkv_store, key: *const c_char) -> bool;
    pub fn mhkv_store_remove_many(store: *mut mhkv_store, keys: *const c_char, size: usize);
    pub fn mhkv_store_remove_under(
        store: *mut mhkv_store,
        prefix: *const c_char,
        separator: *const c_char,
    );
    pub fn mhkv_store_remove_all(store: *mut mhkv_store, keeping_capacity: bool);
    pub fn mhkv_store_import_all(store: *mut mhkv_store, source: *mut mhkv_store) -> usize;

    // Exclusive Access
    pub fn mhkv_store_with_exclusive_lock(
        store: *mut mhkv_store,
        context: *mut c_void,
        body: mhkv_locked_callback,
    );
    pub fn mhkv_store_lock_exclusive(store: *mut mhkv_store) -> bool;
    pub fn mhkv_store_unlock_exclusive(store: *mut mhkv_store) -> bool;

    // Changes
    pub fn mhkv_subscription_cancel(subscription: *mut mhkv_subscription);
    pub fn mhkv_change_batch_has_change_candidate(
        batch: *const mhkv_change_batch,
        key: *const c_char,
    ) -> bool;
    pub fn mhkv_change_batch_has_change_candidates_under(
        batch: *const mhkv_change_batch,
        prefix: *const c_char,
        separator: *const c_char,
    ) -> bool;
    pub fn mhkv_store_subscribe(
        store: *mut mhkv_store,
        context: *mut c_void,
        on_change: mhkv_change_callback,
        release: Option<mhkv_context_release>,
    ) -> *mut mhkv_subscription;
    pub fn mhkv_store_subscribe_key(
        store: *mut mhkv_store,
        key: *const c_char,
        context: *mut c_void,
        on_change: mhkv_change_callback,
        release: Option<mhkv_context_release>,
    ) -> *mut mhkv_subscription;
    pub fn mhkv_store_subscribe_under(
        store: *mut mhkv_store,
        prefix: *const c_char,
        separator: *const c_char,
        context: *mut c_void,
        on_change: mhkv_change_callback,
        release: Option<mhkv_context_release>,
    ) -> *mut mhkv_subscription;
    pub fn mhkv_store_check_for_external_changes(store: *mut mhkv_store);

    // Suspension
    pub fn mhkv_store_is_suspended(store: *mut mhkv_store) -> bool;
    pub fn mhkv_store_suspend(store: *mut mhkv_store);
    pub fn mhkv_store_resume(store: *mut mhkv_store);

    // Closing
    pub fn mhkv_store_is_closed(store: *mut mhkv_store) -> bool;
    pub fn mhkv_store_close(store: *mut mhkv_store);

    // Maintenance
    pub fn mhkv_store_byte_size(store: *mut mhkv_store) -> usize;
    pub fn mhkv_store_used_byte_size(store: *mut mhkv_store) -> usize;
    pub fn mhkv_store_trim(store: *mut mhkv_store);
    pub fn mhkv_store_release_memory(store: *mut mhkv_store);
    pub fn mhkv_store_sync(store: *mut mhkv_store) -> mhkv_status;
    pub fn mhkv_store_is_expiry_enabled(store: *mut mhkv_store) -> bool;
    pub fn mhkv_store_disable_expiry(store: *mut mhkv_store) -> mhkv_status;
    pub fn mhkv_store_rekey(
        store: *mut mhkv_store,
        encryption: mhkv_encryption,
        key: *const c_void,
        key_count: usize,
    ) -> mhkv_status;
    pub fn mhkv_store_back_up(store: *mut mhkv_store, backup: *const c_char) -> mhkv_status;
    pub fn mhkv_store_restore(
        store: *mut mhkv_store,
        backup: *const c_char,
        out_restored: *mut bool,
    ) -> mhkv_status;

    // Directories
    pub fn mhkv_directory_contains_store(directory: *const c_char, id: *const c_char) -> bool;
    pub fn mhkv_directory_is_store_valid(directory: *const c_char, id: *const c_char) -> bool;
    pub fn mhkv_directory_remove_store(
        directory: *const c_char,
        id: *const c_char,
        out_removed: *mut bool,
    ) -> mhkv_status;
    pub fn mhkv_directory_remove_all_stores(
        directory: *const c_char,
        out_count: *mut usize,
    ) -> mhkv_status;
    pub fn mhkv_directory_back_up_store(
        directory: *const c_char,
        id: *const c_char,
        backup: *const c_char,
        out_backed_up: *mut bool,
    ) -> mhkv_status;
    pub fn mhkv_directory_back_up_all_stores(
        directory: *const c_char,
        backup: *const c_char,
        out_count: *mut usize,
    ) -> mhkv_status;
    pub fn mhkv_directory_restore_store(
        directory: *const c_char,
        id: *const c_char,
        backup: *const c_char,
        out_restored: *mut bool,
    ) -> mhkv_status;
    pub fn mhkv_directory_restore_all_stores(
        directory: *const c_char,
        backup: *const c_char,
        out_count: *mut usize,
    ) -> mhkv_status;

    // Logging
    pub fn mhkv_log_minimum_level() -> mhkv_log_level;
    pub fn mhkv_log_set_minimum_level(level: mhkv_log_level);
    pub fn mhkv_log_set_handler(
        context: *mut c_void,
        handler: Option<mhkv_log_callback>,
        release: Option<mhkv_context_release>,
    );

    // Integrity Failures
    pub fn mhkv_subscribe_to_integrity_failures(
        context: *mut c_void,
        on_failure: mhkv_integrity_failure_callback,
        release: Option<mhkv_context_release>,
    ) -> *mut mhkv_subscription;
}
