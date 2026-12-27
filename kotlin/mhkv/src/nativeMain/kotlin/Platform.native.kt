package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.raw
import kotlin.experimental.ExperimentalNativeApi
import kotlin.native.ref.createCleaner

// The action must not hold the store, or the store would always be reachable. It runs once the
// cleaner this returns is collected, which is why the store holds that.
@OptIn(ExperimentalNativeApi::class)
internal actual fun destroyWhenUnreachable(owner: MMKVStore, handle: Long): Any =
  createCleaner(handle) { raw.mhkv_store_destroy(it) }

/** Reads a field that the compiler must not assume the value of, which takes the store itself. */
internal actual fun keepReachable(store: MMKVStore) {
  store.reachabilityFence
}

@OptIn(ExperimentalNativeApi::class)
internal actual fun reportUncaught(error: Throwable): Unit = processUnhandledException(error)
