package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.jni.NativeSubscription
import io.github.mhayes853.mhkv.raw.raw
import java.lang.ref.Cleaner
import java.lang.ref.Reference

private val cleaner = Cleaner.create()

// The action must not hold the store, or the store would always be reachable.
internal actual fun destroyWhenUnreachable(owner: MMKVStore, handle: Long): Any =
  cleaner.register(owner) { raw.mhkv_store_destroy(handle) }

internal actual fun keepReachable(store: MMKVStore): Unit = Reference.reachabilityFence(store)

internal actual fun reportUncaught(error: Throwable) {
  val thread = Thread.currentThread()
  thread.uncaughtExceptionHandler.uncaughtException(thread, error)
}

internal actual fun nativeSubscription(
  cancel: (Long) -> Unit, register: (AutoCloseable) -> Long
): AutoCloseable = NativeSubscription.register(cancel, register)
