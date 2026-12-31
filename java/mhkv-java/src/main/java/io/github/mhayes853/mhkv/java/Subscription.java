package io.github.mhayes853.mhkv.java;

import java.util.concurrent.atomic.AtomicLong;

/** Close to stop listening. A callback already running on another thread may finish. */
public final class Subscription implements AutoCloseable {
  private final AtomicLong handle;

  Subscription(long handle) { this.handle = new AtomicLong(handle); }

  // The library ignores a handle of zero.
  @Override public void close() { Native.LIB.mhkv_subscription_cancel(handle.getAndSet(0)); }
}
