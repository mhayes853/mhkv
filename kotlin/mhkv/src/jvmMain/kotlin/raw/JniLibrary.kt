package io.github.mhayes853.mhkv.raw

internal actual val raw: RawLibrary = JniLibrary.checkingVersion()

/** Calls the library through JNI. `jni.c` implements every function here. */
@Suppress("FunctionName")
internal object JniLibrary : RawLibrary {
  init {
    loadNativeLibraries()
  }


  // Version
  external override fun mhkv_abi_version(): Int

  // Status
  external override fun mhkv_status_message(status: Int): String

  // Expiry
  external override fun mhkv_expiry_never(): Long
  external override fun mhkv_expiry_after(seconds: Double): Long
  external override fun mhkv_expiry_at(secondsSince1970: Double): Long

  // External changes
  external override fun mhkv_external_changes_notifications_only(): Long
  external override fun mhkv_external_changes_polling(
    intervalSeconds: Double, notifications: Boolean
  ): Long
  external override fun mhkv_external_changes_manual(): Long

  // Configuration
  external override fun mhkv_configuration_create(directory: ByteArray, mode: Int): Long
  external override fun mhkv_configuration_create_temporary(): Long
  external override fun mhkv_configuration_destroy(configuration: Long)
  external override fun mhkv_configuration_set_id(configuration: Long, id: ByteArray)
  external override fun mhkv_configuration_set_directory(configuration: Long, directory: ByteArray)
  external override fun mhkv_configuration_directory(
    configuration: Long, buffer: ByteArray?, outLength: LongArray
  )
  external override fun mhkv_configuration_set_mode(configuration: Long, mode: Int)
  external override fun mhkv_configuration_set_read_only(configuration: Long, readOnly: Boolean)
  external override fun mhkv_configuration_set_encryption(
    configuration: Long, encryption: Int, key: ByteArray?
  )
  external override fun mhkv_configuration_set_expected_capacity(configuration: Long, bytes: Long)
  external override fun mhkv_configuration_set_opportunistic_compaction(
    configuration: Long, idleSeconds: Double
  )
  external override fun mhkv_configuration_set_recovery(configuration: Long, recovery: Int)
  external override fun mhkv_configuration_set_file_protection(configuration: Long, protection: Int)
  external override fun mhkv_configuration_set_compare_before_set(
    configuration: Long, enabled: Boolean
  )
  external override fun mhkv_configuration_set_item_size_limit(configuration: Long, bytes: Long)
  external override fun mhkv_configuration_set_default_expiry(configuration: Long, expiry: Long)
  external override fun mhkv_configuration_set_external_changes(
    configuration: Long, externalChanges: Long
  )

  // Stores
  external override fun mhkv_store_open(configuration: Long, outStore: LongArray): Int
  external override fun mhkv_store_destroy(store: Long)

  // Writes
  external override fun mhkv_store_set_bool(
    store: Long, key: ByteArray, value: Boolean, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_int32(
    store: Long, key: ByteArray, value: Int, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_uint32(
    store: Long, key: ByteArray, value: Int, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_int64(
    store: Long, key: ByteArray, value: Long, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_uint64(
    store: Long, key: ByteArray, value: Long, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_float(
    store: Long, key: ByteArray, value: Float, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_double(
    store: Long, key: ByteArray, value: Double, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_string(
    store: Long, key: ByteArray, value: ByteArray, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_bytes(
    store: Long, key: ByteArray, bytes: ByteArray, expiry: Long
  ): Boolean
  external override fun mhkv_store_set_strings(
    store: Long, key: ByteArray, values: ByteArray, expiry: Long
  ): Boolean

  // Reads
  external override fun mhkv_store_get_bool(
    store: Long, key: ByteArray, outValue: BooleanArray
  ): Boolean
  external override fun mhkv_store_get_int32(
    store: Long, key: ByteArray, outValue: IntArray
  ): Boolean
  external override fun mhkv_store_get_uint32(
    store: Long, key: ByteArray, outValue: IntArray
  ): Boolean
  external override fun mhkv_store_get_int64(
    store: Long, key: ByteArray, outValue: LongArray
  ): Boolean
  external override fun mhkv_store_get_uint64(
    store: Long, key: ByteArray, outValue: LongArray
  ): Boolean
  external override fun mhkv_store_get_float(
    store: Long, key: ByteArray, outValue: FloatArray
  ): Boolean
  external override fun mhkv_store_get_double(
    store: Long, key: ByteArray, outValue: DoubleArray
  ): Boolean
  external override fun mhkv_store_value_size(
    store: Long, key: ByteArray, outSize: LongArray
  ): Boolean
  external override fun mhkv_store_get_string(
    store: Long, key: ByteArray, buffer: ByteArray?, outLength: LongArray
  ): Boolean
  external override fun mhkv_store_get_bytes(
    store: Long, key: ByteArray, buffer: ByteArray?, outCount: LongArray
  ): Boolean
  external override fun mhkv_store_get_strings(
    store: Long, key: ByteArray, buffer: ByteArray?, outSize: LongArray, outCount: LongArray
  ): Boolean

  // Keys
  external override fun mhkv_store_contains(store: Long, key: ByteArray): Boolean
  external override fun mhkv_store_count(store: Long): Long
  external override fun mhkv_store_keys(
    store: Long, buffer: ByteArray?, outSize: LongArray, outCount: LongArray
  )
  external override fun mhkv_store_keys_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, buffer: ByteArray?, outSize: LongArray,
    outCount: LongArray
  )

  // Removal
  external override fun mhkv_store_remove(store: Long, key: ByteArray): Boolean
  external override fun mhkv_store_remove_many(store: Long, keys: ByteArray)
  external override fun mhkv_store_remove_under(
    store: Long, prefix: ByteArray, separator: ByteArray?
  )
  external override fun mhkv_store_remove_all(store: Long, keepingCapacity: Boolean)
  external override fun mhkv_store_import_all(store: Long, source: Long): Long

  // Exclusive access
  external override fun mhkv_store_with_exclusive_lock(store: Long, body: LockedCallback)
  external override fun mhkv_store_lock_exclusive(store: Long): Boolean
  external override fun mhkv_store_unlock_exclusive(store: Long): Boolean

  // Changes
  external override fun mhkv_change_batch_has_change_candidate(batch: Long, key: ByteArray): Boolean
  external override fun mhkv_change_batch_has_change_candidates_under(
    batch: Long, prefix: ByteArray, separator: ByteArray?
  ): Boolean
  external override fun mhkv_subscription_cancel(subscription: Long)
  external override fun mhkv_store_subscribe(store: Long, onChange: ChangeCallback): Long
  external override fun mhkv_store_subscribe_key(
    store: Long, key: ByteArray, onChange: ChangeCallback
  ): Long
  external override fun mhkv_store_subscribe_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, onChange: ChangeCallback
  ): Long
  external override fun mhkv_store_check_for_external_changes(store: Long)

  // Suspension
  external override fun mhkv_store_is_suspended(store: Long): Boolean
  external override fun mhkv_store_suspend(store: Long)
  external override fun mhkv_store_resume(store: Long)

  // Closing
  external override fun mhkv_store_is_closed(store: Long): Boolean
  external override fun mhkv_store_close(store: Long)

  // Maintenance
  external override fun mhkv_store_byte_size(store: Long): Long
  external override fun mhkv_store_used_byte_size(store: Long): Long
  external override fun mhkv_store_trim(store: Long)
  external override fun mhkv_store_release_memory(store: Long)
  external override fun mhkv_store_sync(store: Long): Int
  external override fun mhkv_store_is_expiry_enabled(store: Long): Boolean
  external override fun mhkv_store_disable_expiry(store: Long): Int
  external override fun mhkv_store_rekey(store: Long, encryption: Int, key: ByteArray?): Int
  external override fun mhkv_store_back_up(store: Long, backup: ByteArray): Int
  external override fun mhkv_store_restore(
    store: Long, backup: ByteArray, outRestored: BooleanArray
  ): Int

  // Directories
  external override fun mhkv_directory_contains_store(directory: ByteArray, id: ByteArray): Boolean
  external override fun mhkv_directory_is_store_valid(directory: ByteArray, id: ByteArray): Boolean
  external override fun mhkv_directory_remove_store(
    directory: ByteArray, id: ByteArray, outRemoved: BooleanArray
  ): Int
  external override fun mhkv_directory_remove_all_stores(
    directory: ByteArray, outCount: LongArray
  ): Int
  external override fun mhkv_directory_back_up_store(
    directory: ByteArray, id: ByteArray, backup: ByteArray, outBackedUp: BooleanArray
  ): Int
  external override fun mhkv_directory_back_up_all_stores(
    directory: ByteArray, backup: ByteArray, outCount: LongArray
  ): Int
  external override fun mhkv_directory_restore_store(
    directory: ByteArray, id: ByteArray, backup: ByteArray, outRestored: BooleanArray
  ): Int
  external override fun mhkv_directory_restore_all_stores(
    directory: ByteArray, backup: ByteArray, outCount: LongArray
  ): Int

  // Logging
  external override fun mhkv_log_minimum_level(): Int
  external override fun mhkv_log_set_minimum_level(level: Int)
  external override fun mhkv_log_set_handler(handler: LogCallback?)

  // Integrity failures
  external override fun mhkv_subscribe_to_integrity_failures(
    onFailure: IntegrityFailureCallback
  ): Long
}
