@file:Suppress("FunctionName")

package io.github.mhayes853.mhkv.raw

/**
 * The functions of `mhkv.h`, under their own names. The header is the contract, and defines what
 * each of them does. Everything else in the binding is written against this.
 *
 * Kotlin has no pointers on every platform, so the header's types become these:
 *
 * - A handle is its address, and NULL is zero.
 * - A string that is passed in is its UTF-8 and a terminator: see [toCString].
 * - Bytes and packed lists that are passed in are one array, which holds the pointer and the size.
 * - A buffer is an array, whose size is its capacity.
 * - An `out_` parameter is an array of one element.
 * - Unsigned integers, `size_t`, `mhkv_expiry` and `mhkv_external_changes` are the signed type with
 *   the same bits.
 */
internal interface RawLibrary {
  // Version
  fun mhkv_abi_version(): Int

  // Status
  fun mhkv_status_message(status: Int): String

  // Expiry
  fun mhkv_expiry_never(): Long
  fun mhkv_expiry_after(seconds: Double): Long
  fun mhkv_expiry_at(secondsSince1970: Double): Long

  // External changes
  fun mhkv_external_changes_notifications_only(): Long
  fun mhkv_external_changes_polling(intervalSeconds: Double, notifications: Boolean): Long
  fun mhkv_external_changes_manual(): Long

  // Configuration
  fun mhkv_configuration_create(directory: ByteArray, mode: Int): Long
  fun mhkv_configuration_create_temporary(): Long
  fun mhkv_configuration_destroy(configuration: Long)
  fun mhkv_configuration_set_id(configuration: Long, id: ByteArray)
  fun mhkv_configuration_set_directory(configuration: Long, directory: ByteArray)
  fun mhkv_configuration_directory(configuration: Long, buffer: ByteArray?, outLength: LongArray)
  fun mhkv_configuration_set_mode(configuration: Long, mode: Int)
  fun mhkv_configuration_set_read_only(configuration: Long, readOnly: Boolean)
  fun mhkv_configuration_set_encryption(configuration: Long, encryption: Int, key: ByteArray?)
  fun mhkv_configuration_set_expected_capacity(configuration: Long, bytes: Long)
  fun mhkv_configuration_set_opportunistic_compaction(configuration: Long, idleSeconds: Double)
  fun mhkv_configuration_set_recovery(configuration: Long, recovery: Int)
  fun mhkv_configuration_set_file_protection(configuration: Long, protection: Int)
  fun mhkv_configuration_set_compare_before_set(configuration: Long, enabled: Boolean)
  fun mhkv_configuration_set_item_size_limit(configuration: Long, bytes: Long)
  fun mhkv_configuration_set_default_expiry(configuration: Long, expiry: Long)
  fun mhkv_configuration_set_external_changes(configuration: Long, externalChanges: Long)

  // Stores
  fun mhkv_store_open(configuration: Long, outStore: LongArray): Int
  fun mhkv_store_destroy(store: Long)

  // Writes
  fun mhkv_store_set_bool(store: Long, key: ByteArray, value: Boolean, expiry: Long): Boolean
  fun mhkv_store_set_int32(store: Long, key: ByteArray, value: Int, expiry: Long): Boolean
  fun mhkv_store_set_uint32(store: Long, key: ByteArray, value: Int, expiry: Long): Boolean
  fun mhkv_store_set_int64(store: Long, key: ByteArray, value: Long, expiry: Long): Boolean
  fun mhkv_store_set_uint64(store: Long, key: ByteArray, value: Long, expiry: Long): Boolean
  fun mhkv_store_set_float(store: Long, key: ByteArray, value: Float, expiry: Long): Boolean
  fun mhkv_store_set_double(store: Long, key: ByteArray, value: Double, expiry: Long): Boolean
  fun mhkv_store_set_string(store: Long, key: ByteArray, value: ByteArray, expiry: Long): Boolean
  fun mhkv_store_set_bytes(store: Long, key: ByteArray, bytes: ByteArray, expiry: Long): Boolean
  fun mhkv_store_set_strings(store: Long, key: ByteArray, values: ByteArray, expiry: Long): Boolean

  // Reads
  fun mhkv_store_get_bool(store: Long, key: ByteArray, outValue: BooleanArray): Boolean
  fun mhkv_store_get_int32(store: Long, key: ByteArray, outValue: IntArray): Boolean
  fun mhkv_store_get_uint32(store: Long, key: ByteArray, outValue: IntArray): Boolean
  fun mhkv_store_get_int64(store: Long, key: ByteArray, outValue: LongArray): Boolean
  fun mhkv_store_get_uint64(store: Long, key: ByteArray, outValue: LongArray): Boolean
  fun mhkv_store_get_float(store: Long, key: ByteArray, outValue: FloatArray): Boolean
  fun mhkv_store_get_double(store: Long, key: ByteArray, outValue: DoubleArray): Boolean
  fun mhkv_store_value_size(store: Long, key: ByteArray, outSize: LongArray): Boolean
  fun mhkv_store_get_string(
    store: Long, key: ByteArray, buffer: ByteArray?, outLength: LongArray
  ): Boolean
  fun mhkv_store_get_bytes(
    store: Long, key: ByteArray, buffer: ByteArray?, outCount: LongArray
  ): Boolean
  fun mhkv_store_get_strings(
    store: Long, key: ByteArray, buffer: ByteArray?, outSize: LongArray, outCount: LongArray
  ): Boolean

  // Keys
  fun mhkv_store_contains(store: Long, key: ByteArray): Boolean
  fun mhkv_store_count(store: Long): Long
  fun mhkv_store_keys(store: Long, buffer: ByteArray?, outSize: LongArray, outCount: LongArray)
  fun mhkv_store_keys_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, buffer: ByteArray?, outSize: LongArray,
    outCount: LongArray
  )

  // Removal
  fun mhkv_store_remove(store: Long, key: ByteArray): Boolean
  fun mhkv_store_remove_many(store: Long, keys: ByteArray)
  fun mhkv_store_remove_under(store: Long, prefix: ByteArray, separator: ByteArray?)
  fun mhkv_store_remove_all(store: Long, keepingCapacity: Boolean)
  fun mhkv_store_import_all(store: Long, source: Long): Long

  // Exclusive access
  fun mhkv_store_with_exclusive_lock(store: Long, body: LockedCallback)
  fun mhkv_store_lock_exclusive(store: Long): Boolean
  fun mhkv_store_unlock_exclusive(store: Long): Boolean

  // Changes
  fun mhkv_change_batch_has_change_candidate(batch: Long, key: ByteArray): Boolean
  fun mhkv_change_batch_has_change_candidates_under(
    batch: Long, prefix: ByteArray, separator: ByteArray?
  ): Boolean
  fun mhkv_subscription_cancel(subscription: Long)
  fun mhkv_store_subscribe(store: Long, onChange: ChangeCallback): Long
  fun mhkv_store_subscribe_key(store: Long, key: ByteArray, onChange: ChangeCallback): Long
  fun mhkv_store_subscribe_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, onChange: ChangeCallback
  ): Long
  fun mhkv_store_check_for_external_changes(store: Long)

  // Suspension
  fun mhkv_store_is_suspended(store: Long): Boolean
  fun mhkv_store_suspend(store: Long)
  fun mhkv_store_resume(store: Long)

  // Closing
  fun mhkv_store_is_closed(store: Long): Boolean
  fun mhkv_store_close(store: Long)

  // Maintenance
  fun mhkv_store_byte_size(store: Long): Long
  fun mhkv_store_used_byte_size(store: Long): Long
  fun mhkv_store_trim(store: Long)
  fun mhkv_store_release_memory(store: Long)
  fun mhkv_store_sync(store: Long): Int
  fun mhkv_store_is_expiry_enabled(store: Long): Boolean
  fun mhkv_store_disable_expiry(store: Long): Int
  fun mhkv_store_rekey(store: Long, encryption: Int, key: ByteArray?): Int
  fun mhkv_store_back_up(store: Long, backup: ByteArray): Int
  fun mhkv_store_restore(store: Long, backup: ByteArray, outRestored: BooleanArray): Int

  // Directories
  fun mhkv_directory_contains_store(directory: ByteArray, id: ByteArray): Boolean
  fun mhkv_directory_is_store_valid(directory: ByteArray, id: ByteArray): Boolean
  fun mhkv_directory_remove_store(
    directory: ByteArray, id: ByteArray, outRemoved: BooleanArray
  ): Int
  fun mhkv_directory_remove_all_stores(directory: ByteArray, outCount: LongArray): Int
  fun mhkv_directory_back_up_store(
    directory: ByteArray, id: ByteArray, backup: ByteArray, outBackedUp: BooleanArray
  ): Int
  fun mhkv_directory_back_up_all_stores(
    directory: ByteArray, backup: ByteArray, outCount: LongArray
  ): Int
  fun mhkv_directory_restore_store(
    directory: ByteArray, id: ByteArray, backup: ByteArray, outRestored: BooleanArray
  ): Int
  fun mhkv_directory_restore_all_stores(
    directory: ByteArray, backup: ByteArray, outCount: LongArray
  ): Int

  // Logging
  fun mhkv_log_minimum_level(): Int
  fun mhkv_log_set_minimum_level(level: Int)
  fun mhkv_log_set_handler(handler: LogCallback?)

  // Integrity failures
  fun mhkv_subscribe_to_integrity_failures(onFailure: IntegrityFailureCallback): Long
}

/*
 * The header's callbacks. The library keeps each one alive until it releases its context, which
 * the platforms take care of. None of them may throw: nothing can carry an exception through the
 * library to whoever is on the other side of it.
 */

/** `mhkv_locked_callback`. */
internal fun interface LockedCallback {
  fun run()
}

/** `mhkv_change_callback`. */
internal fun interface ChangeCallback {
  /**
   * The parameters are a `mhkv_change_batch` and its fields.
   *
   * @param batch The address of the batch, which is only valid until this returns.
   * @param keys A packed list of the batch's keys, copied out of it.
   */
  fun onChange(batch: Long, kind: Int, wholeStoreReason: Int, isExternal: Boolean, keys: ByteArray)
}

/** `mhkv_log_callback`. The strings are UTF-8, without a terminator. */
internal fun interface LogCallback {
  fun onMessage(level: Int, text: ByteArray, file: ByteArray, function: ByteArray, line: Int)
}

/** `mhkv_integrity_failure_callback`. The identifier is UTF-8, without a terminator. */
internal fun interface IntegrityFailureCallback {
  fun onFailure(id: ByteArray, kind: Int)
}

/** The library this platform reaches, whose version has been checked. */
internal expect val raw: RawLibrary

/** Refuses a library whose interface is not the one this binding was written against. */
internal fun <Library : RawLibrary> Library.checkingVersion(): Library {
  val version = this.mhkv_abi_version()
  check(version == MHKV_ABI_VERSION) {
    "The mhkv library has version $version of its interface, and this package needs version " +
      "$MHKV_ABI_VERSION."
  }
  return this
}
