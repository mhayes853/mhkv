package io.github.mhayes853.mhkv.java;

import java.util.concurrent.atomic.AtomicLong;

/** Close to stop listening. A callback already running on another thread may finish. */
public final class Subscription implements AutoCloseable {
  private final AtomicLong handle = new AtomicLong();

  Subscription() {}

  // A concurrent store close can deliver the final batch before registration returns.
  void attach(long address) {
    if (!handle.compareAndSet(0, address)) Native.LIB.mhkv_subscription_cancel(address);
  }

  @Override public void close() {
    long address = handle.getAndSet(-1);
    if (address != 0 && address != -1) Native.LIB.mhkv_subscription_cancel(address);
  }
}
