package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.raw
import kotlin.concurrent.atomics.AtomicLong
import kotlin.concurrent.atomics.ExperimentalAtomicApi
import kotlin.experimental.ExperimentalNativeApi
import kotlin.native.ref.createCleaner

// The action must not hold the store, or the store would always be reachable. It runs once the
// cleaner this returns is collected, which is why the store holds that.
@OptIn(ExperimentalNativeApi::class)
internal actual fun destroyWhenUnreachable(owner: MMKVStore, handle: Long): Any =
  createCleaner(handle) { raw.mhkv_store_destroy(it) }

/** Reads a field that the compiler must not assume the value of, which takes the store itself. */
internal actual fun keepReachable(store: MMKVStore) {
  store.cleaner
}

@OptIn(ExperimentalNativeApi::class)
internal actual fun reportUncaught(error: Throwable): Unit = processUnhandledException(error)

// A store can close on another thread before register returns its handle.
@OptIn(ExperimentalAtomicApi::class)
internal actual fun nativeSubscription(
  cancel: (Long) -> Unit, register: (AutoCloseable) -> Long
): AutoCloseable {
  val handle = AtomicLong(0L)
  val subscription = AutoCloseable {
    val address = handle.exchange(CLOSED)
    if (address != 0L && address != CLOSED) cancel(address)
  }
  val address = register(subscription)
  if (!handle.compareAndSet(0L, address)) cancel(address)
  return subscription
}

private const val CLOSED = -1L
