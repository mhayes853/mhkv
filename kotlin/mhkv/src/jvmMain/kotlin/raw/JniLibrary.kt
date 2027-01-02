package io.github.mhayes853.mhkv.raw

import io.github.mhayes853.mhkv.jni.ChangeCallback as JniChangeCallback
import io.github.mhayes853.mhkv.jni.LogCallback as JniLogCallback
import io.github.mhayes853.mhkv.jni.MHKVNativeLibrary
import java.util.function.Consumer
import java.util.function.ObjIntConsumer

internal actual val raw: RawLibrary = JniLibrary.checkingVersion()

// Adapt the common Kotlin callbacks to their Java counterparts.
@Suppress("FunctionName")
internal object JniLibrary : MHKVNativeLibrary(), RawLibrary {
  override fun mhkv_configuration_set_change_transport(
    configuration: Long, pollingIntervalSeconds: Double, send: (message: ByteArray) -> Unit
  ) = this.mhkv_configuration_set_change_transport(
    configuration, pollingIntervalSeconds, Consumer(send)
  )

  override fun mhkv_store_with_exclusive_lock(store: Long, body: () -> Unit) =
    this.mhkv_store_with_exclusive_lock(store, Runnable(body))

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

  override fun mhkv_subscribe_to_integrity_failures(
    onFailure: (id: ByteArray, kind: Int) -> Unit
  ): Long = this.mhkv_subscribe_to_integrity_failures(ObjIntConsumer(onFailure))
}
