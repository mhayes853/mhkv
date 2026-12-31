package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.Flow;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

class PublisherTest {
  private static final class Probe<T> implements Flow.Subscriber<T> {
    final LinkedBlockingQueue<Object> events = new LinkedBlockingQueue<>();
    Flow.Subscription subscription;
    public void onSubscribe(Flow.Subscription s) { subscription = s; }
    public void onNext(T item) { events.add(item); }
    public void onError(Throwable error) { events.add(error); }
    public void onComplete() { events.add("done"); }

    Object next() throws InterruptedException {
      Object value = events.poll(5, TimeUnit.SECONDS);
      assertNotNull(value, "Publisher stalled");
      return value;
    }
  }

  @Test void mergedChangesWaitForDemandAndDrainBeforeCompletion() throws Exception {
    var store = MMKVStore.openTemporary();
    var probe = new Probe<ChangeBatch>();
    store.changes().subscribe(probe);
    for (String key : List.of("b", "a", "b")) store.set(key, 42);
    store.close();
    assertTrue(probe.events.isEmpty());
    probe.subscription.request(1);
    assertEquals(List.of("b", "a"), List.copyOf(((ChangeBatch) probe.next()).keys()));
    probe.subscription.request(1);
    assertInstanceOf(ChangeBatch.WholeStore.class, probe.next());
    assertEquals("done", probe.next());
  }

  @Test void wholeStoreSupersedesExternalChangesOnly() {
    try (var store = MMKVStore.openTemporary()) {
      var queue = new PendingChanges(BufferingPolicy.merging());
      var external = new ChangeBatch.ExternalKeys(store, Set.of("external"));
      var local = new ChangeBatch.LocalKeys(store, Set.of("local"));
      var resumed = new ChangeBatch.WholeStore(store, ChangeBatch.Reason.RESUMED, true);
      queue.add(external);
      queue.add(local);
      queue.add(resumed);
      queue.add(external);
      queue.add(resumed);
      assertEquals(local, queue.take());
      assertEquals(resumed, queue.take());
      assertTrue(queue.isEmpty());
    }
  }

  @Test void eachBufferingPolicyKeepsItsOwnOrder() throws Exception {
    try (var store = MMKVStore.openTemporary()) {
      for (var policy : List.of(BufferingPolicy.unlimited(), BufferingPolicy.bufferingNewest(2),
                                 BufferingPolicy.bufferingOldest(2))) {
        var probe = new Probe<ChangeBatch>();
        store.changes(policy).subscribe(probe);
        for (String key : List.of("a", "b", "c")) store.set(key, 1);
        probe.subscription.request(Long.MAX_VALUE);
        var expected = switch (policy.kind) {
          case NEWEST -> List.of("b", "c");
          case OLDEST -> List.of("a", "b");
          default -> List.of("a", "b", "c");
        };
        for (String key : expected) assertEquals(Set.of(key), ((ChangeBatch) probe.next()).keys());
        probe.subscription.cancel();
      }
    }
  }

  @Test void valuesReadLatestAndFinishEvenWithoutFurtherDemand() throws Exception {
    var store = MMKVStore.openTemporary();
    var key = Key.ofInt("a");
    var values = store.values(key);
    var a = new Probe<Optional<Integer>>();
    var b = new Probe<Optional<Integer>>();
    values.subscribe(a);
    values.subscribe(b);
    a.subscription.request(1);
    assertEquals(Optional.empty(), a.next());
    a.subscription.cancel();
    store.set(key, 1);
    store.set(key, 2);
    b.subscription.request(1);
    assertEquals(Optional.of(2), b.next());
    store.close();
    assertEquals("done", b.next());
    assertTrue(a.events.isEmpty());
    var after = new Probe<Optional<Integer>>();
    values.subscribe(after);
    assertEquals("done", after.next());
  }

  @Test void invalidDemandAndReaderFailureAreTerminal() throws Exception {
    try (var store = MMKVStore.openTemporary()) {
      var a = new Probe<ChangeBatch>();
      store.changes().subscribe(a);
      a.subscription.request(0);
      assertInstanceOf(IllegalArgumentException.class, a.next());
      var b = new Probe<Integer>();
      var key = Key.ofInt("n", 0);
      var failure = new IllegalStateException();
      store.<Integer>values(List.of(key), s -> { throw failure; }).subscribe(b);
      b.subscription.request(1);
      assertSame(failure, b.next());
    }
  }

  @Test void consistentSnapshotsResumeAfterSuspension(@TempDir Path dir) throws Exception {
    try (var store = MMKVStore.open(dir, Mode.MULTI_PROCESS)) {
      var a = Key.ofInt("a", 0);
      var b = Key.ofInt("b", 0);
      var probe = new Probe<Integer>();
      store.suspend();
      store.values(List.of(a, b), s -> s.get(a) + s.get(b)).subscribe(probe);
      probe.subscription.request(1);
      store.resume();
      assertEquals(0, probe.next());
      store.runWithExclusiveLock(s -> { s.set(a, 1); s.set(b, 2); });
      probe.subscription.request(1);
      assertEquals(3, probe.next());
    }
  }
}
