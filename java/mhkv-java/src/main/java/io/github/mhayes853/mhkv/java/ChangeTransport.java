package io.github.mhayes853.mhkv.java;

import java.util.function.Consumer;

/**
 * Carries messages between processes that share multi-process stores, in place of the operating
 * system's notifications. The processes must still share the store's files.
 *
 * <p>A message only says that a store changed. It holds no keys or values, so losing, delaying,
 * repeating or reordering one is harmless: reads and writes look for changes anyway, and only
 * listeners hear of them later. Its format is private to the library.
 */
public interface ChangeTransport {
  /**
   * Sends a message to the other processes. Sending it to this one as well is harmless.
   *
   * <p>Called after each write, or after the last of those within a millisecond of each other, on
   * the writing thread or a background one. Return quickly, and do not write to the store.
   * Exceptions go to the thread's uncaught exception handler.
   */
  void send(byte[] message);

  /**
   * Passes each message from another process to the consumer, on any thread, until the result is
   * closed.
   *
   * <p>A store calls this for its first listener, and closes the result when it has none left or is
   * closed. Pass every message to every store that uses the transport. Each knows its own.
   * An exception from this method is thrown to whoever adds the listener.
   */
  AutoCloseable receive(Consumer<byte[]> onMessage);
}
