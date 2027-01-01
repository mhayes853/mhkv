@file:OptIn(ExperimentalForeignApi::class)

package io.github.mhayes853.mhkv.raw

import cmhkv.mhkv_change_batch
import cnames.structs.mhkv_configuration
import cnames.structs.mhkv_store
import cnames.structs.mhkv_subscription
import kotlinx.cinterop.BooleanVar
import kotlinx.cinterop.ByteVar
import kotlinx.cinterop.COpaquePointer
import kotlinx.cinterop.CPointer
import kotlinx.cinterop.CPointerVar
import kotlinx.cinterop.CValuesRef
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.StableRef
import kotlinx.cinterop.alloc
import kotlinx.cinterop.asStableRef
import kotlinx.cinterop.get
import kotlinx.cinterop.memScoped
import kotlinx.cinterop.pointed
import kotlinx.cinterop.ptr
import kotlinx.cinterop.readBytes
import kotlinx.cinterop.refTo
import kotlinx.cinterop.staticCFunction
import kotlinx.cinterop.toCPointer
import kotlinx.cinterop.toKString
import kotlinx.cinterop.toLong
import kotlinx.cinterop.value

internal actual val raw: RawLibrary = CInteropLibrary.checkingVersion()

/**
 * Calls the library through the declarations that cinterop makes from the header, in the package
 * `cmhkv`. Every call names that package: a function here has the name of the one it calls, and
 * some of them would otherwise call themselves.
 */
@Suppress("FunctionName")
private object CInteropLibrary : RawLibrary {
  // Version
  override fun mhkv_abi_version(): Int =
    cmhkv.mhkv_abi_version().toInt()

  // Status
  override fun mhkv_status_message(status: Int): String =
    cmhkv.mhkv_status_message(status)!!.toKString()

  // Expiry
  override fun mhkv_expiry_never(): Long =
    cmhkv.mhkv_expiry_never().toLong()
  override fun mhkv_expiry_after(seconds: Double): Long =
    cmhkv.mhkv_expiry_after(seconds).toLong()
  override fun mhkv_expiry_at(secondsSince1970: Double): Long =
    cmhkv.mhkv_expiry_at(secondsSince1970).toLong()

  // External changes
  override fun mhkv_external_changes_notifications_only(): Long =
    cmhkv.mhkv_external_changes_notifications_only().toLong()
  override fun mhkv_external_changes_polling(
    intervalSeconds: Double, notifications: Boolean
  ): Long =
    cmhkv.mhkv_external_changes_polling(intervalSeconds, notifications).toLong()
  override fun mhkv_external_changes_manual(): Long =
    cmhkv.mhkv_external_changes_manual().toLong()

  // Configuration
  override fun mhkv_configuration_create(directory: ByteArray, mode: Int): Long =
    cmhkv.mhkv_configuration_create(directory.ref(), mode).toLong()
  override fun mhkv_configuration_create_temporary(): Long =
    cmhkv.mhkv_configuration_create_temporary().toLong()
  override fun mhkv_configuration_destroy(configuration: Long) =
    cmhkv.mhkv_configuration_destroy(configuration.asConfiguration())
  override fun mhkv_configuration_set_id(configuration: Long, id: ByteArray) =
    cmhkv.mhkv_configuration_set_id(configuration.asConfiguration(), id.ref())
  override fun mhkv_configuration_set_directory(configuration: Long, directory: ByteArray) =
    cmhkv.mhkv_configuration_set_directory(configuration.asConfiguration(), directory.ref())
  override fun mhkv_configuration_directory(
    configuration: Long, buffer: ByteArray?, outLength: LongArray
  ) =
    cmhkv.mhkv_configuration_directory(
      configuration.asConfiguration(), buffer.ref(), buffer.count(), outLength.sizeRef()
    )
  override fun mhkv_configuration_set_mode(configuration: Long, mode: Int) =
    cmhkv.mhkv_configuration_set_mode(configuration.asConfiguration(), mode)
  override fun mhkv_configuration_set_read_only(configuration: Long, readOnly: Boolean) =
    cmhkv.mhkv_configuration_set_read_only(configuration.asConfiguration(), readOnly)
  override fun mhkv_configuration_set_encryption(
    configuration: Long, encryption: Int, key: ByteArray?
  ) =
    cmhkv.mhkv_configuration_set_encryption(
      configuration.asConfiguration(), encryption, key.ref(), key.count()
    )
  override fun mhkv_configuration_set_expected_capacity(configuration: Long, bytes: Long) =
    cmhkv.mhkv_configuration_set_expected_capacity(configuration.asConfiguration(), bytes.toULong())
  override fun mhkv_configuration_set_opportunistic_compaction(
    configuration: Long, idleSeconds: Double
  ) =
    cmhkv.mhkv_configuration_set_opportunistic_compaction(
      configuration.asConfiguration(), idleSeconds
    )
  override fun mhkv_configuration_set_recovery(configuration: Long, recovery: Int) =
    cmhkv.mhkv_configuration_set_recovery(configuration.asConfiguration(), recovery)
  override fun mhkv_configuration_set_file_protection(configuration: Long, protection: Int) =
    cmhkv.mhkv_configuration_set_file_protection(configuration.asConfiguration(), protection)
  override fun mhkv_configuration_set_compare_before_set(configuration: Long, enabled: Boolean) =
    cmhkv.mhkv_configuration_set_compare_before_set(configuration.asConfiguration(), enabled)
  override fun mhkv_configuration_set_item_size_limit(configuration: Long, bytes: Long) =
    cmhkv.mhkv_configuration_set_item_size_limit(configuration.asConfiguration(), bytes.toULong())
  override fun mhkv_configuration_set_default_expiry(configuration: Long, expiry: Long) =
    cmhkv.mhkv_configuration_set_default_expiry(configuration.asConfiguration(), expiry.toULong())
  override fun mhkv_configuration_set_external_changes(configuration: Long, externalChanges: Long) =
    cmhkv.mhkv_configuration_set_external_changes(
      configuration.asConfiguration(), externalChanges.toULong()
    )
  override fun mhkv_configuration_set_change_transport(
    configuration: Long, pollingIntervalSeconds: Double, send: (message: ByteArray) -> Unit
  ) =
    cmhkv.mhkv_configuration_set_change_transport(
      configuration.asConfiguration(), pollingIntervalSeconds, contextOf(send),
      changeMessageFunction, releaseFunction
    )

  // Stores
  override fun mhkv_store_open(configuration: Long, outStore: LongArray): Int = memScoped {
    val store = alloc<CPointerVar<mhkv_store>>()
    val status = cmhkv.mhkv_store_open(configuration.asConfiguration(), store.ptr)
    if (status == MHKV_OK) outStore[0] = store.value.toLong()
    status
  }
  override fun mhkv_store_destroy(store: Long) =
    cmhkv.mhkv_store_destroy(store.asStore())

  // Writes
  override fun mhkv_store_set_bool(
    store: Long, key: ByteArray, value: Boolean, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_bool(store.asStore(), key.ref(), value, expiry.toULong())
  override fun mhkv_store_set_int32(
    store: Long, key: ByteArray, value: Int, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_int32(store.asStore(), key.ref(), value, expiry.toULong())
  override fun mhkv_store_set_uint32(
    store: Long, key: ByteArray, value: Int, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_uint32(store.asStore(), key.ref(), value.toUInt(), expiry.toULong())
  override fun mhkv_store_set_int64(
    store: Long, key: ByteArray, value: Long, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_int64(store.asStore(), key.ref(), value, expiry.toULong())
  override fun mhkv_store_set_uint64(
    store: Long, key: ByteArray, value: Long, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_uint64(store.asStore(), key.ref(), value.toULong(), expiry.toULong())
  override fun mhkv_store_set_float(
    store: Long, key: ByteArray, value: Float, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_float(store.asStore(), key.ref(), value, expiry.toULong())
  override fun mhkv_store_set_double(
    store: Long, key: ByteArray, value: Double, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_double(store.asStore(), key.ref(), value, expiry.toULong())
  override fun mhkv_store_set_string(
    store: Long, key: ByteArray, value: ByteArray, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_string(store.asStore(), key.ref(), value.ref(), expiry.toULong())
  override fun mhkv_store_set_bytes(
    store: Long, key: ByteArray, bytes: ByteArray, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_bytes(
      store.asStore(), key.ref(), bytes.ref(), bytes.count(), expiry.toULong()
    )
  override fun mhkv_store_set_strings(
    store: Long, key: ByteArray, values: ByteArray, expiry: Long
  ): Boolean =
    cmhkv.mhkv_store_set_strings(
      store.asStore(), key.ref(), values.ref(), values.count(), expiry.toULong()
    )

  // Reads
  override fun mhkv_store_get_bool(store: Long, key: ByteArray, outValue: BooleanArray): Boolean =
    withBoolean(outValue) { cmhkv.mhkv_store_get_bool(store.asStore(), key.ref(), it) }
  override fun mhkv_store_get_int32(store: Long, key: ByteArray, outValue: IntArray): Boolean =
    cmhkv.mhkv_store_get_int32(store.asStore(), key.ref(), outValue.refTo(0))
  override fun mhkv_store_get_uint32(store: Long, key: ByteArray, outValue: IntArray): Boolean =
    cmhkv.mhkv_store_get_uint32(store.asStore(), key.ref(), outValue.asUIntArray().refTo(0))
  override fun mhkv_store_get_int64(store: Long, key: ByteArray, outValue: LongArray): Boolean =
    cmhkv.mhkv_store_get_int64(store.asStore(), key.ref(), outValue.refTo(0))
  override fun mhkv_store_get_uint64(store: Long, key: ByteArray, outValue: LongArray): Boolean =
    cmhkv.mhkv_store_get_uint64(store.asStore(), key.ref(), outValue.sizeRef())
  override fun mhkv_store_get_float(store: Long, key: ByteArray, outValue: FloatArray): Boolean =
    cmhkv.mhkv_store_get_float(store.asStore(), key.ref(), outValue.refTo(0))
  override fun mhkv_store_get_double(store: Long, key: ByteArray, outValue: DoubleArray): Boolean =
    cmhkv.mhkv_store_get_double(store.asStore(), key.ref(), outValue.refTo(0))
  override fun mhkv_store_value_size(store: Long, key: ByteArray, outSize: LongArray): Boolean =
    cmhkv.mhkv_store_value_size(store.asStore(), key.ref(), outSize.sizeRef())
  override fun mhkv_store_get_string(
    store: Long, key: ByteArray, buffer: ByteArray?, outLength: LongArray
  ): Boolean =
    cmhkv.mhkv_store_get_string(
      store.asStore(), key.ref(), buffer.ref(), buffer.count(), outLength.sizeRef()
    )
  override fun mhkv_store_get_bytes(
    store: Long, key: ByteArray, buffer: ByteArray?, outCount: LongArray
  ): Boolean =
    cmhkv.mhkv_store_get_bytes(
      store.asStore(), key.ref(), buffer.ref(), buffer.count(), outCount.sizeRef()
    )
  override fun mhkv_store_get_strings(
    store: Long, key: ByteArray, buffer: ByteArray?, outSize: LongArray, outCount: LongArray
  ): Boolean =
    cmhkv.mhkv_store_get_strings(
      store.asStore(), key.ref(), buffer.ref(), buffer.count(), outSize.sizeRef(),
      outCount.sizeRef()
    )

  // Keys
  override fun mhkv_store_contains(store: Long, key: ByteArray): Boolean =
    cmhkv.mhkv_store_contains(store.asStore(), key.ref())
  override fun mhkv_store_count(store: Long): Long =
    cmhkv.mhkv_store_count(store.asStore()).toLong()
  override fun mhkv_store_keys(
    store: Long, buffer: ByteArray?, outSize: LongArray, outCount: LongArray
  ) =
    cmhkv.mhkv_store_keys(
      store.asStore(), buffer.ref(), buffer.count(), outSize.sizeRef(), outCount.sizeRef()
    )
  override fun mhkv_store_keys_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, buffer: ByteArray?, outSize: LongArray,
    outCount: LongArray
  ) =
    cmhkv.mhkv_store_keys_under(
      store.asStore(), prefix.ref(), separator.ref(), buffer.ref(), buffer.count(),
      outSize.sizeRef(), outCount.sizeRef()
    )

  // Removal
  override fun mhkv_store_remove(store: Long, key: ByteArray): Boolean =
    cmhkv.mhkv_store_remove(store.asStore(), key.ref())
  override fun mhkv_store_remove_many(store: Long, keys: ByteArray) =
    cmhkv.mhkv_store_remove_many(store.asStore(), keys.ref(), keys.count())
  override fun mhkv_store_remove_under(store: Long, prefix: ByteArray, separator: ByteArray?) =
    cmhkv.mhkv_store_remove_under(store.asStore(), prefix.ref(), separator.ref())
  override fun mhkv_store_remove_all(store: Long, keepingCapacity: Boolean) =
    cmhkv.mhkv_store_remove_all(store.asStore(), keepingCapacity)
  override fun mhkv_store_import_all(store: Long, source: Long): Long =
    cmhkv.mhkv_store_import_all(store.asStore(), source.asStore()).toLong()

  // Exclusive access
  override fun mhkv_store_with_exclusive_lock(store: Long, body: () -> Unit) {
    val context = StableRef.create(body)
    try {
      cmhkv.mhkv_store_with_exclusive_lock(store.asStore(), context.asCPointer(), lockedFunction)
    } finally {
      context.dispose()
    }
  }
  override fun mhkv_store_lock_exclusive(store: Long): Boolean =
    cmhkv.mhkv_store_lock_exclusive(store.asStore())
  override fun mhkv_store_unlock_exclusive(store: Long): Boolean =
    cmhkv.mhkv_store_unlock_exclusive(store.asStore())

  // Changes
  override fun mhkv_change_batch_has_change_candidate(batch: Long, key: ByteArray): Boolean =
    cmhkv.mhkv_change_batch_has_change_candidate(batch.asBatch(), key.ref())
  override fun mhkv_change_batch_has_change_candidates_under(
    batch: Long, prefix: ByteArray, separator: ByteArray?
  ): Boolean =
    cmhkv.mhkv_change_batch_has_change_candidates_under(
      batch.asBatch(), prefix.ref(), separator.ref()
    )
  override fun mhkv_subscription_cancel(subscription: Long) =
    cmhkv.mhkv_subscription_cancel(subscription.asSubscription())
  override fun mhkv_store_subscribe(store: Long, onChange: ChangeCallback): Long =
    cmhkv.mhkv_store_subscribe(
      store.asStore(), contextOf(onChange), changeFunction, releaseFunction
    ).toLong()
  override fun mhkv_store_subscribe_key(
    store: Long, key: ByteArray, onChange: ChangeCallback
  ): Long =
    cmhkv.mhkv_store_subscribe_key(
      store.asStore(), key.ref(), contextOf(onChange), changeFunction, releaseFunction
    ).toLong()
  override fun mhkv_store_subscribe_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, onChange: ChangeCallback
  ): Long =
    cmhkv.mhkv_store_subscribe_under(
      store.asStore(), prefix.ref(), separator.ref(), contextOf(onChange), changeFunction,
      releaseFunction
    ).toLong()
  override fun mhkv_store_check_for_external_changes(store: Long) =
    cmhkv.mhkv_store_check_for_external_changes(store.asStore())
  override fun mhkv_store_receive_change_message(store: Long, message: ByteArray) =
    cmhkv.mhkv_store_receive_change_message(store.asStore(), message.ref(), message.count())

  // Suspension
  override fun mhkv_store_is_suspended(store: Long): Boolean =
    cmhkv.mhkv_store_is_suspended(store.asStore())
  override fun mhkv_store_suspend(store: Long) =
    cmhkv.mhkv_store_suspend(store.asStore())
  override fun mhkv_store_resume(store: Long) =
    cmhkv.mhkv_store_resume(store.asStore())

  // Closing
  override fun mhkv_store_is_closed(store: Long): Boolean =
    cmhkv.mhkv_store_is_closed(store.asStore())
  override fun mhkv_store_close(store: Long) =
    cmhkv.mhkv_store_close(store.asStore())

  // Maintenance
  override fun mhkv_store_byte_size(store: Long): Long =
    cmhkv.mhkv_store_byte_size(store.asStore()).toLong()
  override fun mhkv_store_used_byte_size(store: Long): Long =
    cmhkv.mhkv_store_used_byte_size(store.asStore()).toLong()
  override fun mhkv_store_trim(store: Long) =
    cmhkv.mhkv_store_trim(store.asStore())
  override fun mhkv_store_release_memory(store: Long) =
    cmhkv.mhkv_store_release_memory(store.asStore())
  override fun mhkv_store_sync(store: Long): Int =
    cmhkv.mhkv_store_sync(store.asStore())
  override fun mhkv_store_is_expiry_enabled(store: Long): Boolean =
    cmhkv.mhkv_store_is_expiry_enabled(store.asStore())
  override fun mhkv_store_disable_expiry(store: Long): Int =
    cmhkv.mhkv_store_disable_expiry(store.asStore())
  override fun mhkv_store_rekey(store: Long, encryption: Int, key: ByteArray?): Int =
    cmhkv.mhkv_store_rekey(store.asStore(), encryption, key.ref(), key.count())
  override fun mhkv_store_back_up(store: Long, backup: ByteArray): Int =
    cmhkv.mhkv_store_back_up(store.asStore(), backup.ref())
  override fun mhkv_store_restore(store: Long, backup: ByteArray, outRestored: BooleanArray): Int =
    withBoolean(outRestored) { cmhkv.mhkv_store_restore(store.asStore(), backup.ref(), it) }

  // Directories
  override fun mhkv_directory_contains_store(directory: ByteArray, id: ByteArray): Boolean =
    cmhkv.mhkv_directory_contains_store(directory.ref(), id.ref())
  override fun mhkv_directory_is_store_valid(directory: ByteArray, id: ByteArray): Boolean =
    cmhkv.mhkv_directory_is_store_valid(directory.ref(), id.ref())
  override fun mhkv_directory_remove_store(
    directory: ByteArray, id: ByteArray, outRemoved: BooleanArray
  ): Int =
    withBoolean(outRemoved) { cmhkv.mhkv_directory_remove_store(directory.ref(), id.ref(), it) }
  override fun mhkv_directory_remove_all_stores(directory: ByteArray, outCount: LongArray): Int =
    cmhkv.mhkv_directory_remove_all_stores(directory.ref(), outCount.sizeRef())
  override fun mhkv_directory_back_up_store(
    directory: ByteArray, id: ByteArray, backup: ByteArray, outBackedUp: BooleanArray
  ): Int =
    withBoolean(outBackedUp) { cmhkv.mhkv_directory_back_up_store(
      directory.ref(), id.ref(), backup.ref(), it
    ) }
  override fun mhkv_directory_back_up_all_stores(
    directory: ByteArray, backup: ByteArray, outCount: LongArray
  ): Int =
    cmhkv.mhkv_directory_back_up_all_stores(directory.ref(), backup.ref(), outCount.sizeRef())
  override fun mhkv_directory_restore_store(
    directory: ByteArray, id: ByteArray, backup: ByteArray, outRestored: BooleanArray
  ): Int =
    withBoolean(outRestored) { cmhkv.mhkv_directory_restore_store(
      directory.ref(), id.ref(), backup.ref(), it
    ) }
  override fun mhkv_directory_restore_all_stores(
    directory: ByteArray, backup: ByteArray, outCount: LongArray
  ): Int =
    cmhkv.mhkv_directory_restore_all_stores(directory.ref(), backup.ref(), outCount.sizeRef())

  // Logging
  override fun mhkv_log_minimum_level(): Int =
    cmhkv.mhkv_log_minimum_level()
  override fun mhkv_log_set_minimum_level(level: Int) =
    cmhkv.mhkv_log_set_minimum_level(level)
  override fun mhkv_log_set_handler(handler: LogCallback?) {
    if (handler == null) {
      cmhkv.mhkv_log_set_handler(null, null, null)
    } else {
      cmhkv.mhkv_log_set_handler(contextOf(handler), logFunction, releaseFunction)
    }
  }

  // Integrity failures
  override fun mhkv_subscribe_to_integrity_failures(
    onFailure: (id: ByteArray, kind: Int) -> Unit
  ): Long =
    cmhkv.mhkv_subscribe_to_integrity_failures(
      contextOf(onFailure), integrityFailureFunction, releaseFunction
    ).toLong()
}

// Callbacks

/** Keeps `callback` alive until [releaseFunction] is called with the context this returns. */
private fun contextOf(callback: Any): COpaquePointer = StableRef.create(callback).asCPointer()

private val releaseFunction = staticCFunction { context: COpaquePointer? ->
  context!!.asStableRef<Any>().dispose()
}

private val lockedFunction = staticCFunction { context: COpaquePointer?, _: CPointer<mhkv_store>? ->
  context!!.asStableRef<() -> Unit>().get()()
}

private val changeFunction =
  staticCFunction { context: COpaquePointer?, batch: CPointer<mhkv_change_batch>? ->
    val fields = batch!!.pointed
    context!!.asStableRef<ChangeCallback>().get().onChange(
      batch.toLong(), fields.kind.toInt(), fields.whole_store_reason, fields.is_external,
      fields.packedKeys()
    )
  }

private val changeMessageFunction =
  staticCFunction { context: COpaquePointer?, message: COpaquePointer?, size: ULong ->
    context!!.asStableRef<(ByteArray) -> Unit>().get()(message!!.readBytes(size.toInt()))
  }

private val logFunction =
  staticCFunction {
      context: COpaquePointer?, level: Int, text: CPointer<ByteVar>?, file: CPointer<ByteVar>?,
      function: CPointer<ByteVar>?, line: Int ->
    context!!.asStableRef<LogCallback>().get()
      .onMessage(level, text.copyString(), file.copyString(), function.copyString(), line)
  }

private val integrityFailureFunction =
  staticCFunction { context: COpaquePointer?, id: CPointer<ByteVar>?, kind: Int ->
    context!!.asStableRef<(ByteArray, Int) -> Unit>().get()(id.copyString(), kind)
  }

private fun mhkv_change_batch.packedKeys(): ByteArray {
  val keys = this.keys ?: return ByteArray(0)
  // Each key is copied with its terminator, which is what a packed list is.
  val copies = List(this.key_count.toInt()) { keys[it].copyString(terminators = 1) }
  val packed = ByteArray(copies.sumOf { it.size })
  var end = 0
  for (copy in copies) {
    copy.copyInto(packed, end)
    end += copy.size
  }
  return packed
}

private fun CPointer<ByteVar>?.copyString(terminators: Int = 0): ByteArray {
  // Not `strlen` of `platform.posix`, which has every program that uses it link `libcrypt.so.1`,
  // and many distributions of Linux no longer install that.
  var length = 0
  while (this!![length] != 0.toByte()) length += 1
  return this.readBytes(length + terminators)
}

// Conversions

private fun Long.asConfiguration() = this.toCPointer<mhkv_configuration>()

private fun Long.asStore() = this.toCPointer<mhkv_store>()

private fun Long.asBatch() = this.toCPointer<mhkv_change_batch>()

private fun Long.asSubscription() = this.toCPointer<mhkv_subscription>()

/** The array's elements, for the length of one call. An empty array has none to point to. */
private fun ByteArray?.ref(): CValuesRef<ByteVar>? =
  if (this == null || this.isEmpty()) null else this.refTo(0)

private fun ByteArray?.count(): ULong = (this?.size ?: 0).toULong()

private fun LongArray.sizeRef() = this.asULongArray().refTo(0)

/** Lends `body` a C boolean, which becomes the element of `out` once `body` returns. */
private inline fun <R> withBoolean(
  out: BooleanArray, body: (CPointer<BooleanVar>) -> R
): R = memScoped {
  val value = alloc<BooleanVar>()
  value.value = out[0]
  val result = body(value.ptr)
  out[0] = value.value
  result
}
