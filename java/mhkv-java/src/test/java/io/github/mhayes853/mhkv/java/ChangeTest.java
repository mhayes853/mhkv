package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ChangeTest {
  @Test void handlesShareChangesAndClosing(@TempDir Path dir) {
    var a = MMKVStore.open(dir, Mode.SINGLE_PROCESS);
    var b = MMKVStore.open(dir, Mode.SINGLE_PROCESS);
    var changes = new ArrayList<ChangeBatch>();
    var sub = a.subscribeUnder("user", changes::add);
    b.runWithExclusiveLock(s -> {
      s.set("user.b", 1);
      s.set("user.a", 2);
      s.set("other", 3);
      s.set("user.b", 4);
    });
    var batch = assertInstanceOf(ChangeBatch.LocalKeys.class, changes.get(0));
    assertEquals(List.of("user.b", "user.a"), List.copyOf(batch.keys()));
    assertTrue(batch.hasChangeCandidatesUnder("user"));
    assertFalse(batch.hasChangeCandidatesUnder("use"));
    assertEquals(4, batch.get(Key.ofInt("user.b", 0)));
    assertThrows(UnsupportedOperationException.class, () -> batch.keys().clear());
    b.close();
    assertEquals(2, changes.size());
    assertEquals(ChangeBatch.Reason.CLOSED, ((ChangeBatch.WholeStore) changes.get(1)).reason());
    sub.close();
    sub.close();
  }

  @Test void listenerCanCloseItselfAndObserveMissingValues() {
    try (var store = MMKVStore.openTemporary()) {
      var calls = new AtomicInteger();
      var sub = new AtomicReference<Subscription>();
      sub.set(store.subscribe(batch -> {
        calls.incrementAndGet();
        sub.get().close();
      }));
      var values = new ArrayList<Optional<Integer>>();
      var observer = store.observe(Key.ofInt("n"), values::add);
      store.set("n", 1);
      store.set("other", 1);
      store.remove("n");
      observer.close();
      store.set("n", 2);
      assertEquals(1, calls.get());
      assertEquals(List.of(Optional.empty(), Optional.of(1), Optional.empty()), values);
    }
  }

  @Test void observerCanCloseAgainFromTheFinalBatch() {
    var store = MMKVStore.openTemporary();
    var key = Key.ofInt("n", 0);
    store.set(key, 42);
    var sub = new AtomicReference<Subscription>();
    var values = new ArrayList<Integer>();
    sub.set(store.observe(key, value -> {
      if (store.isClosed()) sub.get().close();
      values.add(value);
    }));
    store.close();
    sub.get().close();
    assertEquals(List.of(42, 0), values);

    var late = store.observe(key, values::add);
    late.close();
    assertEquals(List.of(42, 0, 0), values);
  }

  @Test void callbackErrorsStayOnTheJavaSide() {
    var thread = Thread.currentThread();
    var previous = thread.getUncaughtExceptionHandler();
    var failure = new IllegalArgumentException();
    var caught = new AtomicReference<Throwable>();
    thread.setUncaughtExceptionHandler((t, e) -> caught.set(e));
    try (var store = MMKVStore.openTemporary()) {
      assertThrows(IllegalArgumentException.class, () ->
        store.observe(Key.ofInt("n"), v -> { throw failure; }));
      store.set("n", 1);
      assertNull(caught.get());
      store.subscribe("n", batch -> { throw failure; });
      assertTrue(store.set("n", 2));
      assertSame(failure, caught.get());
    } finally {
      thread.setUncaughtExceptionHandler(previous);
    }
  }
}
