package io.github.mhayes853.mhkv.java;

import io.github.mhayes853.mhkv.jni.NativeSubscription;
import java.util.function.ToLongFunction;

/**
 * Close to stop listening. Store listeners close automatically with their store.
 * A callback already running on another thread may finish.
 */
public final class Subscription implements AutoCloseable {
  private final NativeSubscription delegate;

  Subscription(ToLongFunction<NativeSubscription> register) {
    delegate = NativeSubscription.register(Native.LIB::mhkv_subscription_cancel, register);
  }

  @Override public void close() { delegate.close(); }
}
