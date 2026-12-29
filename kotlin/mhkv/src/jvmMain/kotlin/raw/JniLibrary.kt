package io.github.mhayes853.mhkv.raw

import io.github.mhayes853.mhkv.jni.ChangeCallback as JniChangeCallback
import io.github.mhayes853.mhkv.jni.IntegrityFailureCallback as JniIntegrityFailureCallback
import io.github.mhayes853.mhkv.jni.LockedCallback as JniLockedCallback
import io.github.mhayes853.mhkv.jni.LogCallback as JniLogCallback
import io.github.mhayes853.mhkv.jni.MhkvLibrary

internal actual val raw: RawLibrary = JniLibrary.checkingVersion()

/**
 * Calls the library through JNI. [MhkvLibrary] has every function, and only those that take a callback
 * are here as well: its callbacks are types of Java, which common code cannot name.
 */
@Suppress("FunctionName")
internal object JniLibrary : MhkvLibrary(), RawLibrary {
  override fun mhkv_store_with_exclusive_lock(store: Long, body: LockedCallback) =
    this.mhkv_store_with_exclusive_lock(store, JniLockedCallback(body::run))

  override fun mhkv_store_subscribe(store: Long, onChange: ChangeCallback): Long =
    this.mhkv_store_subscribe(store, JniChangeCallback(onChange::onChange))

  override fun mhkv_store_subscribe_key(
    store: Long, key: ByteArray, onChange: ChangeCallback
  ): Long = this.mhkv_store_subscribe_key(store, key, JniChangeCallback(onChange::onChange))

  override fun mhkv_store_subscribe_under(
    store: Long, prefix: ByteArray, separator: ByteArray?, onChange: ChangeCallback
  ): Long =
    this.mhkv_store_subscribe_under(store, prefix, separator, JniChangeCallback(onChange::onChange))

  override fun mhkv_log_set_handler(handler: LogCallback?) =
    this.mhkv_log_set_handler(handler?.let { JniLogCallback(it::onMessage) })

  override fun mhkv_subscribe_to_integrity_failures(onFailure: IntegrityFailureCallback): Long =
    this.mhkv_subscribe_to_integrity_failures(JniIntegrityFailureCallback(onFailure::onFailure))
}
