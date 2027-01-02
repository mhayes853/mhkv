package io.github.mhayes853.mhkv.java;

import java.util.function.Consumer;

/** Receives a transport's messages while a store has listeners. */
final class ChangeReceiver {
  private final ChangeTransport transport;
  private final Consumer<byte[]> onMessage;
  private int listeners;
  private AutoCloseable stop;

  ChangeReceiver(ChangeTransport transport, Consumer<byte[]> onMessage) {
    this.transport = transport;
    this.onMessage = onMessage;
  }

  // Call the transport without holding the lock. It may hold one of its own while it delivers a
  // message, which can add or close a listener.

  void addListener() {
    synchronized (this) {
      if (listeners++ > 0) return;
    }
    try {
      // The listener being added keeps the count above zero, so nothing needs this any sooner.
      var stop = transport.receive(onMessage);
      synchronized (this) { this.stop = stop; }
    } catch (Throwable error) {
      removeListener();
      throw error;
    }
  }

  void removeListener() {
    AutoCloseable stop;
    synchronized (this) {
      if (--listeners > 0) return;
      stop = this.stop;
      this.stop = null;
    }
    if (stop == null) return;
    try {
      stop.close();
    } catch (Throwable failure) {
      Native.report(failure);
    }
  }
}
