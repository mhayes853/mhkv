package io.github.mhayes853.mhkv.java;

import java.util.ArrayDeque;
import java.util.LinkedHashSet;
import java.util.Set;

/** Mirrors Swift's ChangeQueue. The subscription serializes access to this queue. */
final class PendingChanges {
  private final BufferingPolicy policy;
  private final ArrayDeque<ChangeBatch> queue = new ArrayDeque<>();
  private final Set<String> local = new LinkedHashSet<>();
  private final Set<String> external = new LinkedHashSet<>();

  PendingChanges(BufferingPolicy policy) { this.policy = policy; }

  boolean isEmpty() { return queue.isEmpty(); }

  void add(ChangeBatch batch) {
    if (policy.kind != BufferingPolicy.Kind.MERGE) {
      if (queue.size() == policy.capacity) {
        if (policy.kind == BufferingPolicy.Kind.OLDEST) return;
        queue.removeFirst();
      }
      queue.add(batch);
      return;
    }

    if (batch instanceof ChangeBatch.WholeStore whole) {
      for (var item : queue) {
        if (item instanceof ChangeBatch.WholeStore w && w.reason() == whole.reason()) return;
      }
      queue.removeIf(ChangeBatch.ExternalKeys.class::isInstance);
      external.clear();
      queue.add(whole);
    } else {
      boolean isLocal = batch instanceof ChangeBatch.LocalKeys;
      if (!isLocal && queue.stream().anyMatch(ChangeBatch.WholeStore.class::isInstance)) return;
      var keys = isLocal ? local : external;
      if (keys.isEmpty()) queue.add(batch);
      keys.addAll(batch.keys());
    }
  }

  ChangeBatch take() {
    var first = queue.removeFirst();
    if (policy.kind != BufferingPolicy.Kind.MERGE || first instanceof ChangeBatch.WholeStore) {
      return first;
    }
    boolean isLocal = first instanceof ChangeBatch.LocalKeys;
    var keys = isLocal ? local : external;
    var result = isLocal ? new ChangeBatch.LocalKeys(first.store(), keys)
                         : new ChangeBatch.ExternalKeys(first.store(), keys);
    keys.clear();
    return result;
  }
}
