// Raw backend contract mirroring swift/Sources/CMHKV/include/mhkv.h one-to-one.

export const MHKV_ABI_VERSION = 4 as const;

// Status codes
export const MHKV_OK = 0 as const;
export const MHKV_OPEN_FAILED = 1 as const;
export const MHKV_INVALID_ENCRYPTION_KEY = 2 as const;
export const MHKV_REKEY_FAILED = 3 as const;
export const MHKV_STORE_IS_OPEN = 4 as const;
export const MHKV_STORES_ARE_OPEN = 5 as const;
export const MHKV_DIRECTORY_UNREADABLE = 6 as const;
export const MHKV_STORE_IS_SUSPENDED = 7 as const;
export const MHKV_INVALID_ARGUMENT = 8 as const;
export const MHKV_BACKUP_FAILED = 9 as const;
export const MHKV_RESTORE_FAILED = 10 as const;
export const MHKV_STORES_NOT_BACKED_UP = 11 as const;
export const MHKV_STORES_NOT_RESTORED = 12 as const;
export const MHKV_BACKUP_INVALID = 13 as const;
export const MHKV_BACKUP_IS_STORE_DIRECTORY = 14 as const;
export const MHKV_WRITE_FAILED = 15 as const;
export const MHKV_APP_GROUP_CONTAINER_UNAVAILABLE = 16 as const;
export const MHKV_DISABLE_EXPIRY_FAILED = 17 as const;
export const MHKV_UNKNOWN_ERROR = 18 as const;
export const MHKV_STORE_IS_CLOSED = 19 as const;
export const MHKV_WRONG_ENCRYPTION_KEY = 20 as const;
export const MHKV_SYNC_FAILED = 21 as const;

// Expiry
export const MHKV_EXPIRY_DEFAULT = 0n;

// External changes
export const MHKV_EXTERNAL_CHANGES_DEFAULT = 0n;

// Kinds of change
export const MHKV_CHANGE_LOCAL_KEYS = 0 as const;
export const MHKV_CHANGE_EXTERNAL_KEYS = 1 as const;
export const MHKV_CHANGE_WHOLE_STORE = 2 as const;

// Reasons for a whole-store change
export const MHKV_WHOLE_STORE_REASON_NONE = -1 as const;
export const MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE = 0 as const;
export const MHKV_WHOLE_STORE_REASON_RESUMED = 1 as const;
export const MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP = 2 as const;
export const MHKV_WHOLE_STORE_REASON_CLOSED = 3 as const;

// Mode
export const MHKV_MODE_SINGLE_PROCESS = 0 as const;
export const MHKV_MODE_MULTI_PROCESS = 1 as const;

// Encryption
export const MHKV_ENCRYPTION_NONE = 0 as const;
export const MHKV_ENCRYPTION_AES128 = 1 as const;
export const MHKV_ENCRYPTION_AES256 = 2 as const;

// Recovery
export const MHKV_RECOVERY_DISCARD = 0 as const;
export const MHKV_RECOVERY_RECOVER = 1 as const;

// File protection
export const MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION = 0 as const;
export const MHKV_FILE_PROTECTION_NONE = 1 as const;
export const MHKV_FILE_PROTECTION_UNCHANGED = 2 as const;

// Logging
export const MHKV_LOG_INFO = 1 as const;
export const MHKV_LOG_WARNING = 2 as const;
export const MHKV_LOG_ERROR = 3 as const;
export const MHKV_LOG_NONE = 4 as const;

// Integrity failures
export const MHKV_INTEGRITY_FAILURE_CHECKSUM = 0 as const;
export const MHKV_INTEGRITY_FAILURE_FILE_LENGTH = 1 as const;
export const MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY = 2 as const;

/** Opaque handle wrapping a `mhkv_configuration *`. */
export type ConfigurationHandle = { readonly __mhkv_brand: 'configuration' };

/** Opaque handle wrapping a `mhkv_store *`. */
export type StoreHandle = { readonly __mhkv_brand: 'store' };

/** Opaque handle wrapping a `mhkv_subscription *`. */
export type SubscriptionHandle = { readonly __mhkv_brand: 'subscription' };

/** Opaque `mhkv_expiry` (`uint64_t`) returned by the C expiry constructors. */
export type RawExpiry = bigint;

/** Opaque `mhkv_external_changes` (`uint64_t`) returned by the C external-change constructors. */
export type RawExternalChanges = bigint;

export interface RawChangeBatch {
  /** One of the `MHKV_CHANGE_*` values. */
  readonly kind: number;
  /** One of the `MHKV_WHOLE_STORE_REASON_*` values. */
  readonly wholeStoreReason: number;
  readonly isExternal: boolean;
  /** Empty for a whole-store change, after which any key may have changed. */
  readonly keys: readonly string[];
}

export interface RawLogMessage {
  readonly level: number;
  readonly text: string;
  readonly file: string;
  readonly functionName: string;
  readonly line: number;
}

export interface MHKVRaw {
  // Version & status
  mhkv_abi_version(): number;
  mhkv_status_message(status: number): string;

  // Expiry
  mhkv_expiry_never(): RawExpiry;
  mhkv_expiry_after(seconds: number): RawExpiry;
  mhkv_expiry_at(secondsSince1970: number): RawExpiry;

  // External changes
  mhkv_external_changes_notifications_only(): RawExternalChanges;
  mhkv_external_changes_polling(
    intervalSeconds: number,
    notifications: boolean,
  ): RawExternalChanges;
  mhkv_external_changes_manual(): RawExternalChanges;

  // Configuration
  mhkv_configuration_create(directory: string, mode: number): ConfigurationHandle;
  mhkv_configuration_create_temporary(): ConfigurationHandle;
  mhkv_configuration_destroy(configuration: ConfigurationHandle | null): void;
  mhkv_configuration_set_id(configuration: ConfigurationHandle, id: string): void;
  mhkv_configuration_set_directory(
    configuration: ConfigurationHandle,
    directory: string,
  ): void;
  mhkv_configuration_directory(configuration: ConfigurationHandle): string;
  mhkv_configuration_set_mode(configuration: ConfigurationHandle, mode: number): void;
  mhkv_configuration_set_read_only(
    configuration: ConfigurationHandle,
    readOnly: boolean,
  ): void;
  mhkv_configuration_set_encryption(
    configuration: ConfigurationHandle,
    encryption: number,
    key: Uint8Array | null,
  ): void;
  mhkv_configuration_set_expected_capacity(
    configuration: ConfigurationHandle,
    bytes: number,
  ): void;
  mhkv_configuration_set_opportunistic_compaction(
    configuration: ConfigurationHandle,
    idleSeconds: number,
  ): void;
  mhkv_configuration_set_recovery(configuration: ConfigurationHandle, recovery: number): void;
  mhkv_configuration_set_file_protection(
    configuration: ConfigurationHandle,
    protection: number,
  ): void;
  mhkv_configuration_set_compare_before_set(
    configuration: ConfigurationHandle,
    enabled: boolean,
  ): void;
  mhkv_configuration_set_item_size_limit(
    configuration: ConfigurationHandle,
    bytes: number,
  ): void;
  mhkv_configuration_set_default_expiry(
    configuration: ConfigurationHandle,
    expiry: RawExpiry,
  ): void;
  mhkv_configuration_set_external_changes(
    configuration: ConfigurationHandle,
    externalChanges: RawExternalChanges,
  ): void;
  /** The binding releases `send`, which the C function takes a release function for. */
  mhkv_configuration_set_change_transport(
    configuration: ConfigurationHandle,
    pollingIntervalSeconds: number,
    send: (message: Uint8Array) => void,
  ): void;

  // Stores
  mhkv_store_open(
    configuration: ConfigurationHandle,
  ): { readonly status: number; readonly store: StoreHandle | null };
  mhkv_store_destroy(store: StoreHandle | null): void;

  // Writes
  mhkv_store_set_bool(
    store: StoreHandle,
    key: string,
    value: boolean,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_int32(
    store: StoreHandle,
    key: string,
    value: number,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_uint32(
    store: StoreHandle,
    key: string,
    value: number,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_int64(
    store: StoreHandle,
    key: string,
    value: bigint,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_uint64(
    store: StoreHandle,
    key: string,
    value: bigint,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_float(
    store: StoreHandle,
    key: string,
    value: number,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_double(
    store: StoreHandle,
    key: string,
    value: number,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_string(
    store: StoreHandle,
    key: string,
    value: string,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_bytes(
    store: StoreHandle,
    key: string,
    value: Uint8Array,
    expiry: RawExpiry,
  ): boolean;
  mhkv_store_set_strings(
    store: StoreHandle,
    key: string,
    values: readonly string[],
    expiry: RawExpiry,
  ): boolean;

  // Reads
  mhkv_store_get_bool(store: StoreHandle, key: string): boolean | undefined;
  mhkv_store_get_int32(store: StoreHandle, key: string): number | undefined;
  mhkv_store_get_uint32(store: StoreHandle, key: string): number | undefined;
  mhkv_store_get_int64(store: StoreHandle, key: string): bigint | undefined;
  mhkv_store_get_uint64(store: StoreHandle, key: string): bigint | undefined;
  mhkv_store_get_float(store: StoreHandle, key: string): number | undefined;
  mhkv_store_get_double(store: StoreHandle, key: string): number | undefined;
  mhkv_store_value_size(store: StoreHandle, key: string): number | undefined;
  mhkv_store_get_string(store: StoreHandle, key: string): string | undefined;
  mhkv_store_get_bytes(store: StoreHandle, key: string): Uint8Array | undefined;
  mhkv_store_get_strings(store: StoreHandle, key: string): string[] | undefined;

  // Keys & removal
  mhkv_store_contains(store: StoreHandle, key: string): boolean;
  mhkv_store_count(store: StoreHandle): number;
  mhkv_store_keys(store: StoreHandle): string[];
  mhkv_store_keys_under(
    store: StoreHandle,
    prefix: string,
    separator: string | null,
  ): string[];
  mhkv_store_remove(store: StoreHandle, key: string): boolean;
  mhkv_store_remove_many(store: StoreHandle, keys: readonly string[]): void;
  mhkv_store_remove_under(
    store: StoreHandle,
    prefix: string,
    separator: string | null,
  ): void;
  mhkv_store_remove_all(store: StoreHandle, keepingCapacity: boolean): void;
  mhkv_store_import_all(store: StoreHandle, source: StoreHandle): number;

  // Exclusive access
  mhkv_store_with_exclusive_lock(
    store: StoreHandle,
    body: (store: StoreHandle) => void,
  ): void;
  mhkv_store_lock_exclusive(store: StoreHandle): boolean;
  mhkv_store_unlock_exclusive(store: StoreHandle): boolean;

  // Changes
  mhkv_change_batch_has_change_candidate(batch: RawChangeBatch, key: string): boolean;
  mhkv_change_batch_has_change_candidates_under(
    batch: RawChangeBatch,
    prefix: string,
    separator: string | null,
  ): boolean;
  mhkv_subscription_cancel(subscription: SubscriptionHandle | null): void;
  mhkv_store_subscribe(
    store: StoreHandle,
    onChange: (batch: RawChangeBatch) => void,
  ): SubscriptionHandle;
  mhkv_store_subscribe_key(
    store: StoreHandle,
    key: string,
    onChange: (batch: RawChangeBatch) => void,
  ): SubscriptionHandle;
  mhkv_store_subscribe_under(
    store: StoreHandle,
    prefix: string,
    separator: string | null,
    onChange: (batch: RawChangeBatch) => void,
  ): SubscriptionHandle;
  mhkv_store_check_for_external_changes(store: StoreHandle): void;
  mhkv_store_receive_change_message(store: StoreHandle, message: Uint8Array): void;

  // Suspension & closing
  mhkv_store_is_suspended(store: StoreHandle): boolean;
  mhkv_store_suspend(store: StoreHandle): void;
  mhkv_store_resume(store: StoreHandle): void;
  mhkv_store_is_closed(store: StoreHandle): boolean;
  mhkv_store_close(store: StoreHandle): void;

  // Maintenance & backup
  mhkv_store_byte_size(store: StoreHandle): number;
  mhkv_store_used_byte_size(store: StoreHandle): number;
  mhkv_store_trim(store: StoreHandle): void;
  mhkv_store_release_memory(store: StoreHandle): void;
  mhkv_store_sync(store: StoreHandle): number;
  mhkv_store_is_expiry_enabled(store: StoreHandle): boolean;
  mhkv_store_disable_expiry(store: StoreHandle): number;
  mhkv_store_rekey(
    store: StoreHandle,
    encryption: number,
    key: Uint8Array | null,
  ): number;
  mhkv_store_back_up(store: StoreHandle, backup: string): number;
  mhkv_store_restore(
    store: StoreHandle,
    backup: string,
  ): { readonly status: number; readonly restored: boolean };

  // Directories
  mhkv_directory_contains_store(directory: string, id: string): boolean;
  mhkv_directory_is_store_valid(directory: string, id: string): boolean;
  mhkv_directory_remove_store(
    directory: string,
    id: string,
  ): { readonly status: number; readonly removed: boolean };
  mhkv_directory_remove_all_stores(
    directory: string,
  ): { readonly status: number; readonly count: number };
  mhkv_directory_back_up_store(
    directory: string,
    id: string,
    backup: string,
  ): { readonly status: number; readonly backedUp: boolean };
  mhkv_directory_back_up_all_stores(
    directory: string,
    backup: string,
  ): { readonly status: number; readonly count: number };
  mhkv_directory_restore_store(
    directory: string,
    id: string,
    backup: string,
  ): { readonly status: number; readonly restored: boolean };
  mhkv_directory_restore_all_stores(
    directory: string,
    backup: string,
  ): { readonly status: number; readonly count: number };

  // Logging & integrity failures
  mhkv_log_minimum_level(): number;
  mhkv_log_set_minimum_level(level: number): void;
  mhkv_log_set_handler(handler: ((message: RawLogMessage) => void) | null): void;
  mhkv_subscribe_to_integrity_failures(
    onFailure: (id: string, kind: number) => void,
  ): SubscriptionHandle;
}

/** Exhaustive list of every `mhkv_*` C function that a backend must expose. */
export const MHKV_RAW_FUNCTIONS: readonly (keyof MHKVRaw)[] = [
  'mhkv_abi_version',
  'mhkv_status_message',
  'mhkv_expiry_never',
  'mhkv_expiry_after',
  'mhkv_expiry_at',
  'mhkv_external_changes_notifications_only',
  'mhkv_external_changes_polling',
  'mhkv_external_changes_manual',
  'mhkv_configuration_create',
  'mhkv_configuration_create_temporary',
  'mhkv_configuration_destroy',
  'mhkv_configuration_set_id',
  'mhkv_configuration_set_directory',
  'mhkv_configuration_directory',
  'mhkv_configuration_set_mode',
  'mhkv_configuration_set_read_only',
  'mhkv_configuration_set_encryption',
  'mhkv_configuration_set_expected_capacity',
  'mhkv_configuration_set_opportunistic_compaction',
  'mhkv_configuration_set_recovery',
  'mhkv_configuration_set_file_protection',
  'mhkv_configuration_set_compare_before_set',
  'mhkv_configuration_set_item_size_limit',
  'mhkv_configuration_set_default_expiry',
  'mhkv_configuration_set_external_changes',
  'mhkv_configuration_set_change_transport',
  'mhkv_store_open',
  'mhkv_store_destroy',
  'mhkv_store_set_bool',
  'mhkv_store_set_int32',
  'mhkv_store_set_uint32',
  'mhkv_store_set_int64',
  'mhkv_store_set_uint64',
  'mhkv_store_set_float',
  'mhkv_store_set_double',
  'mhkv_store_set_string',
  'mhkv_store_set_bytes',
  'mhkv_store_set_strings',
  'mhkv_store_get_bool',
  'mhkv_store_get_int32',
  'mhkv_store_get_uint32',
  'mhkv_store_get_int64',
  'mhkv_store_get_uint64',
  'mhkv_store_get_float',
  'mhkv_store_get_double',
  'mhkv_store_value_size',
  'mhkv_store_get_string',
  'mhkv_store_get_bytes',
  'mhkv_store_get_strings',
  'mhkv_store_contains',
  'mhkv_store_count',
  'mhkv_store_keys',
  'mhkv_store_keys_under',
  'mhkv_store_remove',
  'mhkv_store_remove_many',
  'mhkv_store_remove_under',
  'mhkv_store_remove_all',
  'mhkv_store_import_all',
  'mhkv_store_with_exclusive_lock',
  'mhkv_store_lock_exclusive',
  'mhkv_store_unlock_exclusive',
  'mhkv_change_batch_has_change_candidate',
  'mhkv_change_batch_has_change_candidates_under',
  'mhkv_subscription_cancel',
  'mhkv_store_subscribe',
  'mhkv_store_subscribe_key',
  'mhkv_store_subscribe_under',
  'mhkv_store_check_for_external_changes',
  'mhkv_store_receive_change_message',
  'mhkv_store_is_suspended',
  'mhkv_store_suspend',
  'mhkv_store_resume',
  'mhkv_store_is_closed',
  'mhkv_store_close',
  'mhkv_store_byte_size',
  'mhkv_store_used_byte_size',
  'mhkv_store_trim',
  'mhkv_store_release_memory',
  'mhkv_store_sync',
  'mhkv_store_is_expiry_enabled',
  'mhkv_store_disable_expiry',
  'mhkv_store_rekey',
  'mhkv_store_back_up',
  'mhkv_store_restore',
  'mhkv_directory_contains_store',
  'mhkv_directory_is_store_valid',
  'mhkv_directory_remove_store',
  'mhkv_directory_remove_all_stores',
  'mhkv_directory_back_up_store',
  'mhkv_directory_back_up_all_stores',
  'mhkv_directory_restore_store',
  'mhkv_directory_restore_all_stores',
  'mhkv_log_minimum_level',
  'mhkv_log_set_minimum_level',
  'mhkv_log_set_handler',
  'mhkv_subscribe_to_integrity_failures',
];

/**
 * Verifies that `raw` implements the exact ABI version this package was built against.
 * Throws an `Error` on mismatch or missing functions.
 */
export function assertBackendCompatible(raw: MHKVRaw): void {
  if (typeof raw.mhkv_abi_version !== 'function') {
    throw new Error('MHKV backend does not expose mhkv_abi_version()');
  }
  const actual = raw.mhkv_abi_version();
  if (actual !== MHKV_ABI_VERSION) {
    throw new Error(
      `MHKV ABI version mismatch: expected ${MHKV_ABI_VERSION}, got ${actual}`,
    );
  }
  for (const name of MHKV_RAW_FUNCTIONS) {
    if (typeof raw[name] !== 'function') {
      throw new Error(`MHKV backend is missing required raw function "${name}"`);
    }
  }
}
