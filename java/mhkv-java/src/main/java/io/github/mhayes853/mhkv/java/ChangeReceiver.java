package io.github.mhayes853.mhkv.java;

import java.util.function.Consumer;

/** Receives a transport's messages while a store has listeners. */
final class ChangeReceiver {
  private final ChangeTransport transport;
  private final Consumer<byte[]> onMessage;
  private int listeners;
  private Reception reception;

  ChangeReceiver(ChangeTransport transport, Consumer<byte[]> onMessage) {
    this.transport = transport;
    this.onMessage = onMessage;
  }

  // Call the transport without holding the lock. It may hold one of its own while it delivers a
  // message, which can add or close a listener.

  void addListener() {
    Reception started;
    synchronized (this) {
      if (listeners++ > 0) return;
      started = reception = new Reception();
    }
    try {
      started.set(transport.receive(onMessage));
    } catch (Throwable error) {
      removeListener();
      throw error;
    }
  }

  void removeListener() {
    Reception ended;
    synchronized (this) {
      if (--listeners > 0) return;
      ended = reception;
    }
    ended.end();
  }

  /** One call to receive, which can be told to end before it returns. */
  private static final class Reception {
    private AutoCloseable stop;
    private boolean ended;

    void set(AutoCloseable stop) {
      synchronized (this) {
        this.stop = stop;
        if (!ended) return;
      }
      close(stop);
    }

    void end() {
      AutoCloseable stop;
      synchronized (this) {
        ended = true;
        stop = this.stop;
      }
      if (stop != null) close(stop);
    }

    private static void close(AutoCloseable stop) {
      try {
        stop.close();
      } catch (Throwable failure) {
        Native.report(failure);
      }
    }
  }
}
