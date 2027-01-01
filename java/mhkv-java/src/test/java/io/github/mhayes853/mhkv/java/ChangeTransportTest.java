package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ChangeTransportTest {
  /** Keeps what it is given to send, and who receives. */
  private static final class RecordingTransport implements ChangeTransport {
    final List<byte[]> sent = new ArrayList<>();
    final List<Consumer<byte[]>> receivers = new ArrayList<>();
    RuntimeException failure;

    @Override public void send(byte[] message) {
      sent.add(message);
      if (failure != null) throw failure;
    }

    @Override public AutoCloseable receive(Consumer<byte[]> onMessage) {
      if (failure != null) throw failure;
      receivers.add(onMessage);
      return () -> {
        receivers.remove(onMessage);
        if (failure != null) throw new IOException(failure);
      };
    }
  }

  private static MMKVStore open(Path dir, Mode mode, ExternalChanges changes) {
    return MMKVStore.open(MMKVConfiguration.builder(dir, mode).externalChanges(changes).build());
  }

  private static MMKVStore open(Path dir, ChangeTransport transport) {
    return open(dir, Mode.MULTI_PROCESS, ExternalChanges.transport(transport));
  }

  @Test void sendsWritesAndReceivesMessages(@TempDir Path dir) {
    var transport = new RecordingTransport();
    try (var store = open(dir, transport)) {
      var batches = new ArrayList<ChangeBatch>();
      store.subscribe(batches::add);
      assertTrue(store.set("key", 1));
      // Sends a message that is held back to be shared with the next write.
      store.sync();
      assertFalse(transport.sent.isEmpty());
      for (var message : List.of(transport.sent.get(0), new byte[0], new byte[] {-1})) {
        transport.receivers.get(0).accept(message);
      }
      assertEquals(1, batches.size());
    }
  }

  @Test void receivesWhileItHasListenersAndIsOpen(@TempDir Path dir) {
    var transport = new RecordingTransport();
    var store = open(dir, transport);
    assertEquals(0, transport.receivers.size());
    var first = store.subscribe(batch -> {});
    var second = store.subscribe("key", batch -> {});
    assertEquals(1, transport.receivers.size());
    first.close();
    first.close();
    assertEquals(1, transport.receivers.size());
    second.close();
    assertEquals(0, transport.receivers.size());

    assertThrows(IllegalArgumentException.class, () -> store.subscribe("\0", batch -> {}));
    assertEquals(0, transport.receivers.size());

    var last = store.subscribe(batch -> {});
    assertEquals(1, transport.receivers.size());
    store.close();
    assertEquals(0, transport.receivers.size());
    last.close();
    store.subscribe(batch -> {}).close();
    assertEquals(0, transport.receivers.size());
  }

  @Test void singleProcessStoresIgnoreIt(@TempDir Path dir) {
    var transport = new RecordingTransport();
    try (var store = open(dir, Mode.SINGLE_PROCESS, ExternalChanges.transport(transport))) {
      store.subscribe(batch -> {});
      store.set("key", 1);
      store.sync();
      assertEquals(0, transport.receivers.size());
      assertEquals(0, transport.sent.size());
    }
  }

  @Test void failuresDoNotReachWrites(@TempDir Path dir) {
    var thread = Thread.currentThread();
    var previous = thread.getUncaughtExceptionHandler();
    var caught = new AtomicReference<Throwable>();
    thread.setUncaughtExceptionHandler((t, e) -> caught.set(e));
    var transport = new RecordingTransport();
    try (var store = open(dir, transport)) {
      var sub = store.subscribe(batch -> {});
      transport.failure = new IllegalStateException("offline");
      assertTrue(store.set("key", 1));
      store.sync();
      assertSame(transport.failure, caught.get());
      sub.close();
      assertSame(transport.failure, assertInstanceOf(IOException.class, caught.get()).getCause());
      assertSame(transport.failure, assertThrows(
        IllegalStateException.class, () -> store.subscribe(batch -> {})));
      transport.failure = null;
      store.subscribe(batch -> {}).close();
      assertEquals(0, transport.receivers.size());
    } finally {
      thread.setUncaughtExceptionHandler(previous);
    }
  }

  @Test void canPollAsWell(@TempDir Path dir) {
    var transport = new RecordingTransport();
    try (var store = open(
      dir, Mode.MULTI_PROCESS, ExternalChanges.transport(transport, Duration.ofSeconds(1)))) {
      store.subscribe(batch -> {});
    }
    for (var interval : List.of(Duration.ZERO, Duration.ofSeconds(-1))) {
      ConfigurationTest.fails(Status.INVALID_ARGUMENT, () ->
        open(dir, Mode.MULTI_PROCESS, ExternalChanges.transport(transport, interval)));
    }
  }

  @Test void stopsAReceptionThatEndsBeforeItBegins() {
    var receiver = new AtomicReference<ChangeReceiver>();
    var transport = new RecordingTransport();
    var ending = new ChangeTransport() {
      @Override public void send(byte[] message) {}
      @Override public AutoCloseable receive(Consumer<byte[]> onMessage) {
        receiver.get().removeListener();
        return transport.receive(onMessage);
      }
    };
    receiver.set(new ChangeReceiver(ending, message -> {}));
    receiver.get().addListener();
    assertEquals(0, transport.receivers.size());
  }

  @Test void hearsOfAnotherProcess(@TempDir Path dir) throws Exception {
    var transport = new RecordingTransport();
    try (var store = open(dir, transport)) {
      store.set("mine", 1);
      var heard = new CountDownLatch(1);
      var batch = new AtomicReference<ChangeBatch>();
      store.subscribe("theirs", change -> {
        if (batch.compareAndSet(null, change)) heard.countDown();
      });
      var process = new ProcessBuilder(
        new File(System.getProperty("java.home"), "bin/java").getPath(), "-cp",
        System.getProperty("java.class.path"), OtherProcess.class.getName(), dir.toString()
      ).redirectError(ProcessBuilder.Redirect.INHERIT).start();
      try (var messages = process.inputReader()) {
        for (var line : (Iterable<String>) messages.lines()::iterator) {
          transport.receivers.get(0).accept(Base64.getDecoder().decode(line));
        }
      }
      assertEquals(0, process.waitFor());
      assertTrue(heard.await(10, TimeUnit.SECONDS));
      var keys = assertInstanceOf(ChangeBatch.ExternalKeys.class, batch.get());
      assertEquals(List.of("theirs"), List.copyOf(keys.keys()));
      assertEquals(2, store.getInt("theirs").orElseThrow());
    }
  }

  /** Changes the store the test above listens to, and prints what its transport sends. */
  static final class OtherProcess {
    public static void main(String[] arguments) {
      var printing = new ChangeTransport() {
        @Override public void send(byte[] message) {
          System.out.println(Base64.getEncoder().encodeToString(message));
        }
        @Override public AutoCloseable receive(Consumer<byte[]> onMessage) { return () -> {}; }
      };
      try (var store = open(Path.of(arguments[0]), printing)) {
        if (!store.set("theirs", 2)) throw new IllegalStateException("The write was turned away");
      }
    }
  }
}
