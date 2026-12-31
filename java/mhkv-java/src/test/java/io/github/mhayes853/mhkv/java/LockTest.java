package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.util.Optional;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

class LockTest {
  @Test void concurrentUpdatesAreSerialized() throws Exception {
    var pool = Executors.newFixedThreadPool(6);
    try (var store = MMKVStore.openTemporary()) {
      var count = Key.ofInt("count", 0);
      var tasks = IntStream.range(0, 6).mapToObj(i -> pool.submit(() -> {
        for (int j = 0; j < 100; j++) assertTrue(store.update(count, n -> n + 1));
      })).toList();
      for (var task : tasks) task.get(10, TimeUnit.SECONDS);
      assertEquals(600, store.get(count));
      assertTrue(store.update(Key.ofInt("count"), n -> Optional.empty()));
      assertFalse(store.contains(count));
    } finally {
      pool.shutdownNow();
    }
  }

  @Test void rethrowsOutsideNativeCodeAndDefersClose() {
    var store = MMKVStore.openTemporary();
    var failure = new AssertionError();
    assertSame(failure, assertThrows(AssertionError.class,
      () -> store.tryWithExclusiveLock(s -> { throw failure; })));
    assertTrue(store.tryWithExclusiveLock(s -> {
      s.close();
      return s.set("key", 1);
    }).orElseThrow());
    assertTrue(store.isClosed());
    assertTrue(store.tryWithExclusiveLock(s -> fail()).isEmpty());
    assertFalse(store.withExclusiveLock(s -> s.set("key", 2)).booleanValue());
  }

  @Test void suspendedStoreSkipsUpdates(@TempDir Path dir) {
    try (var store = MMKVStore.open(dir, Mode.MULTI_PROCESS)) {
      store.runWithExclusiveLock(MMKVStore::suspend);
      assertFalse(store.update(Key.ofInt("x", 0), n -> fail()));
      store.resume();
      assertEquals(Optional.of(1), store.tryWithExclusiveLock(s -> s.withExclusiveLock(t -> 1)));
    }
  }
}
