package io.github.mhayes853.mhkv.java;

import io.github.mhayes853.mhkv.jni.NativeSubscription;
import java.util.function.LongConsumer;
import java.util.function.ToLongFunction;

/**
 * Close to stop listening. Store listeners close automatically with their store.
 * A callback already running on another thread may finish.
 */
public final class Subscription implements AutoCloseable {
  private final NativeSubscription delegate;

  Subscription(ToLongFunction<NativeSubscription> register) {
    this(Native.LIB::mhkv_subscription_cancel, register);
  }

  private Subscription(LongConsumer cancel, ToLongFunction<NativeSubscription> register) {
    delegate = NativeSubscription.register(cancel, register);
  }

  /** The receiver, which may be null, receives until the subscription is cancelled. */
  static Subscription receiving(ChangeReceiver receiver, ToLongFunction<NativeSubscription> register) {
    if (receiver == null) return new Subscription(register);
    receiver.addListener();
    try {
      return new Subscription(address -> {
        Native.LIB.mhkv_subscription_cancel(address);
        receiver.removeListener();
      }, register);
    } catch (Throwable error) {
      receiver.removeListener();
      throw error;
    }
  }

  @Override public void close() { delegate.close(); }
}
