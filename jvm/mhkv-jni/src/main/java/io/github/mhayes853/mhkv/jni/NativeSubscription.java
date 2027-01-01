package io.github.mhayes853.mhkv.jni;

import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongConsumer;
import java.util.function.ToLongFunction;

/** Owns a native subscription until either the listener or its caller closes it. */
public final class NativeSubscription implements AutoCloseable {
  private static final long CLOSED = -1;
  private final AtomicLong handle = new AtomicLong();
  private final LongConsumer cancel;

  private NativeSubscription(LongConsumer cancel) {
    this.cancel = cancel;
  }

  public static NativeSubscription register(
    LongConsumer cancel, ToLongFunction<NativeSubscription> register
  ) {
    var subscription = new NativeSubscription(cancel);
    long address = register.applyAsLong(subscription);
    // Another thread can deliver the final batch before registration returns.
    if (!subscription.handle.compareAndSet(0, address)) cancel.accept(address);
    return subscription;
  }

  @Override public void close() {
    long address = handle.getAndSet(CLOSED);
    if (address != 0 && address != CLOSED) cancel.accept(address);
  }
}
