package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;

import java.lang.ref.Cleaner;
import java.lang.ref.Reference;
import java.nio.file.Path;
import java.util.function.LongFunction;
import java.util.function.LongConsumer;

/**
 * Thread-safe handle to a store. Closing any handle closes the shared store for all of them.
 * A closed store reads as empty and rejects writes. Open a new handle to use it again.
 */
public final class MMKVStore implements AutoCloseable {
  private static final Cleaner CLEANER = Cleaner.create();
  private final MMKVConfiguration configuration;
  private final long handle;

  private MMKVStore(MMKVConfiguration configuration, long handle) {
    this.configuration = configuration;
    this.handle = handle;
    CLEANER.register(this, () -> LIB.mhkv_store_destroy(handle));
  }

  public static MMKVStore open(MMKVConfiguration configuration) {
    return new MMKVStore(configuration, configuration.open());
  }

  public static MMKVStore open(Path directory, Mode mode) {
    return open(MMKVConfiguration.builder(directory, mode).build());
  }

  public static MMKVStore openTemporary() { return open(MMKVConfiguration.temporary().build()); }

  public MMKVConfiguration configuration() { return configuration; }

  private <T> T access(LongFunction<T> body) {
    try {
      return body.apply(handle);
    } finally {
      Reference.reachabilityFence(this);
    }
  }

  private void perform(LongConsumer body) {
    access(h -> { body.accept(h); return null; });
  }

  public boolean isClosed() { return access(LIB::mhkv_store_is_closed); }
  public boolean isSuspended() { return access(LIB::mhkv_store_is_suspended); }

  /** Pause multi-process access. Single-process stores ignore this call. */
  public void suspend() { perform(LIB::mhkv_store_suspend); }
  public void resume() { perform(LIB::mhkv_store_resume); }

  @Override public void close() { perform(LIB::mhkv_store_close); }
}
