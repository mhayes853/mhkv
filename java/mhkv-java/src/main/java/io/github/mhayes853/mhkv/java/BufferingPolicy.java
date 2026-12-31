package io.github.mhayes853.mhkv.java;

/** Per-subscriber buffering for changes when demand falls behind writes. */
public final class BufferingPolicy {
  enum Kind { MERGE, ALL, NEWEST, OLDEST }
  final Kind kind;
  final int capacity;

  private BufferingPolicy(Kind kind, int capacity) {
    if (capacity <= 0) throw new IllegalArgumentException("Capacity must be positive");
    this.kind = kind;
    this.capacity = capacity;
  }

  /** Merge pending keys by kind and keep one whole-store event per reason. */
  public static BufferingPolicy merging() { return new BufferingPolicy(Kind.MERGE, 1); }
  /** Keep every batch. A stalled subscriber can consume unbounded memory. */
  public static BufferingPolicy unlimited() { return new BufferingPolicy(Kind.ALL, Integer.MAX_VALUE); }
  public static BufferingPolicy bufferingNewest(int n) { return new BufferingPolicy(Kind.NEWEST, n); }
  public static BufferingPolicy bufferingOldest(int n) { return new BufferingPolicy(Kind.OLDEST, n); }
}
