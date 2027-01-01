package io.github.mhayes853.mhkv.jni;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class NativeSubscriptionTest {
  @Test void closingDuringRegistrationReleasesTheHandleWhenItArrives() {
    var cancelled = new ArrayList<Long>();
    var subscription = NativeSubscription.register(cancelled::add, owner -> {
      CompletableFuture.runAsync(owner::close).join();
      assertTrue(cancelled.isEmpty());
      return 42;
    });
    assertEquals(List.of(42L), cancelled);
    subscription.close();
    assertEquals(List.of(42L), cancelled);
  }

  @Test void concurrentCloseReleasesTheHandleOnce() {
    var calls = new AtomicInteger();
    var subscription = NativeSubscription.register(address -> {
      assertEquals(42, address);
      calls.incrementAndGet();
    }, owner -> 42);
    IntStream.range(0, 100).parallel().forEach(i -> subscription.close());
    assertEquals(1, calls.get());
  }
}
