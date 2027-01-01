package io.github.mhayes853.mhkv.java;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.Flow;
import java.util.concurrent.ForkJoinPool;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

/** One independent listener, demand counter and serial drain per subscriber. */
abstract class StorePublisher<T> implements Flow.Subscription {
  private final Flow.Subscriber<? super T> subscriber;
  private Subscription listener;
  private long demand;
  private boolean draining = true; // Until start finishes.
  boolean closed;
  private boolean cancelled;
  private Throwable error;

  private StorePublisher(Flow.Subscriber<? super T> subscriber) {
    this.subscriber = Objects.requireNonNull(subscriber);
  }

  static Flow.Publisher<ChangeBatch> changes(MMKVStore store, BufferingPolicy policy) {
    Objects.requireNonNull(policy);
    return subscriber -> new StorePublisher<ChangeBatch>(subscriber) {
      private final PendingChanges pending = new PendingChanges(policy);

      @Override void add(ChangeBatch batch) { pending.add(batch); }
      @Override boolean hasNext() { return !pending.isEmpty(); }
      @Override Supplier<Optional<ChangeBatch>> take() {
        var next = Optional.of(pending.take());
        return () -> next;
      }
    }.start(store, store::subscribe);
  }

  static <R> Flow.Publisher<R> values(
    MMKVStore store, List<? extends StoreKey<?>> keys, Function<MMKVStore, R> read
  ) {
    var watched = List.copyOf(keys);
    if (watched.isEmpty()) throw new IllegalArgumentException("Provide at least one key");
    Objects.requireNonNull(read);
    // One key is left to the library to filter, which then only calls back when it may have changed.
    Function<Consumer<ChangeBatch>, Subscription> subscribe = watched.size() == 1
      ? listener -> store.subscribe(watched.get(0), listener) : store::subscribe;
    return subscriber -> new StorePublisher<R>(subscriber) {
      private boolean dirty = true;

      @Override void add(ChangeBatch batch) {
        if (watched.stream().anyMatch(batch::hasChangeCandidate)) dirty = true;
      }

      @Override boolean hasNext() { return dirty && !closed; }
      @Override Supplier<Optional<R>> take() {
        dirty = false;
        return () -> store.tryWithExclusiveLock(read);
      }
    }.start(store, subscribe);
  }

  // These methods run under the monitor. Invoke the returned reader outside it.
  abstract void add(ChangeBatch batch);
  abstract boolean hasNext();
  abstract Supplier<Optional<T>> take();

  final void start(MMKVStore store, Function<Consumer<ChangeBatch>, Subscription> subscribe) {
    var registration = subscribe.apply(this::changed);
    boolean alreadyClosed = store.isClosed();
    synchronized (this) {
      listener = registration;
      closed |= alreadyClosed;
    }
    try {
      subscriber.onSubscribe(this);
    } catch (Throwable thrown) {
      cancel();
      throw thrown;
    }
    synchronized (this) {
      draining = false;
      schedule();
    }
  }

  private synchronized void changed(ChangeBatch batch) {
    if (closed || cancelled) return;
    add(batch);
    closed = batch instanceof ChangeBatch.WholeStore w && w.reason() == ChangeBatch.Reason.CLOSED;
    schedule();
  }

  @Override public synchronized void request(long n) {
    if (cancelled) return;
    if (n <= 0) error = new IllegalArgumentException("Demand must be positive");
    else demand = n > Long.MAX_VALUE - demand ? Long.MAX_VALUE : demand + n;
    schedule();
  }

  @Override public void cancel() {
    synchronized (this) {
      if (cancelled) return;
      cancelled = true;
    }
    listener.close();
  }

  private void schedule() {
    if (!draining && !cancelled && (error != null || closed || (demand > 0 && hasNext()))) {
      draining = true;
      ForkJoinPool.commonPool().execute(this::drain);
    }
  }

  private void drain() {
    while (true) {
      Supplier<Optional<T>> reader;
      Throwable failure;
      synchronized (this) {
        if (cancelled) return;
        failure = error;
        if (failure != null || (closed && !hasNext())) {
          cancelled = true;
          reader = null;
        } else if (demand == 0 || !hasNext()) {
          draining = false;
          return;
        } else {
          reader = take();
        }
      }

      if (reader == null) {
        listener.close();
        if (failure == null) subscriber.onComplete();
        else subscriber.onError(failure);
        return;
      }

      Optional<T> value;
      try {
        value = reader.get();
      } catch (Throwable thrown) {
        synchronized (this) { error = thrown; }
        continue;
      }
      // Access while suspended or closed consumes no demand.
      if (value.isEmpty()) continue;
      synchronized (this) {
        if (cancelled || error != null) continue;
        if (demand != Long.MAX_VALUE) demand--;
      }
      try {
        subscriber.onNext(value.get());
      } catch (Throwable thrown) {
        cancel();
        throw thrown;
      }
    }
  }
}
