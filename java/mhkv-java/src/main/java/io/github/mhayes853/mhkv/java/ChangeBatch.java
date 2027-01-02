package io.github.mhayes853.mhkv.java;

import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.Optional;
import java.util.Set;

/** An immutable description of a change. Reads use the store's current contents. */
public sealed interface ChangeBatch {
  MMKVStore store();
  Set<String> keys();
  boolean isExternal();

  enum Reason { EXTERNAL_CHANGE, RESUMED, RESTORED_FROM_BACKUP, CLOSED }

  record LocalKeys(MMKVStore store, Set<String> keys) implements ChangeBatch {
    public LocalKeys { keys = Collections.unmodifiableSet(new LinkedHashSet<>(keys)); }
    public boolean isExternal() { return false; }
  }

  record ExternalKeys(MMKVStore store, Set<String> keys) implements ChangeBatch {
    public ExternalKeys { keys = Collections.unmodifiableSet(new LinkedHashSet<>(keys)); }
    public boolean isExternal() { return true; }
  }

  record WholeStore(MMKVStore store, Reason reason, boolean isExternal) implements ChangeBatch {
    public Set<String> keys() { return Set.of(); }
  }

  default boolean hasChangeCandidate(String key) {
    return this instanceof WholeStore || keys().contains(key);
  }

  default boolean hasChangeCandidate(StoreKey<?> key) { return hasChangeCandidate(key.name()); }

  default boolean hasChangeCandidatesUnder(String prefix) {
    return hasChangeCandidatesUnder(prefix, ".");
  }

  default boolean hasChangeCandidatesUnder(String prefix, String separator) {
    if (this instanceof WholeStore || prefix.isEmpty()) return true;
    String start = prefix + separator;
    return keys().stream().anyMatch(k -> k.equals(prefix)
      || (k.length() > start.length() && k.startsWith(start)));
  }

  default <T> Optional<T> get(Key<T> key) { return store().get(key); }
  default <T> T get(DefaultedKey<T> key) { return store().get(key); }
}
