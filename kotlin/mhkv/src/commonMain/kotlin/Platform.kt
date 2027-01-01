package io.github.mhayes853.mhkv

/**
 * Destroys the store at [handle] once [owner] can no longer be reached.
 *
 * @return An object that [owner] must hold for as long as it can be reached.
 */
internal expect fun destroyWhenUnreachable(owner: MMKVStore, handle: Long): Any

/** Keeps [store] reachable until this is called, however little is done with it before. */
internal expect fun keepReachable(store: MMKVStore)

/** Hands [error] to whatever the platform does with one that nothing catches. */
internal expect fun reportUncaught(error: Throwable)

/**
 * Runs [body] on behalf of the library, which an exception must not reach. What [body] throws is
 * reported as an exception that nothing caught.
 */
internal inline fun reportingUncaught(body: () -> Unit) {
  try {
    body()
  } catch (error: Throwable) {
    reportUncaught(error)
  }
}

/** Shares cancellation between the caller and the listener, even during registration. */
internal expect fun nativeSubscription(
  cancel: (Long) -> Unit, register: (AutoCloseable) -> Long
): AutoCloseable
