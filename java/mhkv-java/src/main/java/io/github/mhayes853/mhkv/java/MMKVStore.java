package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.MHKV_WHOLE_STORE_REASON_CLOSED;

import io.github.mhayes853.mhkv.jni.ChangeCallback;
import java.lang.ref.Cleaner;
import java.lang.ref.Reference;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.OptionalInt;
import java.util.OptionalLong;
import java.util.Set;
import java.util.concurrent.Flow;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.LongConsumer;
import java.util.function.LongFunction;
import java.util.function.ToLongFunction;
import java.util.function.UnaryOperator;

/**
 * Thread-safe handle to a store. Closing any handle closes the shared store for all of them.
 * A closed store reads as empty and rejects writes. Open a new handle to use it again.
 */
public final class MMKVStore implements AutoCloseable {
  private static final Cleaner CLEANER = Cleaner.create();
  private final MMKVConfiguration configuration;
  private final long handle;
  private final ChangeReceiver receiver;

  private MMKVStore(MMKVConfiguration configuration, long handle) {
    this.configuration = configuration;
    this.handle = handle;
    var transport = configuration.externalChanges().transport;
    boolean receives = transport != null && configuration.mode() == Mode.MULTI_PROCESS;
    receiver = receives ? new ChangeReceiver(transport, this::receiveChangeMessage) : null;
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

  /** Reads bool, returning empty when the key is missing. */
  public Optional<Boolean> getBoolean(String key) {
    boolean[] out = new boolean[1];
    return access(h -> LIB.mhkv_store_get_bool(h, cString(key), out))
      ? Optional.of(out[0]) : Optional.empty();
  }

  public boolean getBooleanOrDefault(String key, boolean fallback) {
    return getBoolean(key).orElse(fallback);
  }

  public boolean set(String key, boolean value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, boolean value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_bool(h, cString(key), value, expiry.bits));
  }

  /** Reads int32, returning empty when the key is missing. */
  public OptionalInt getInt(String key) {
    int[] out = new int[1];
    return access(h -> LIB.mhkv_store_get_int32(h, cString(key), out))
      ? OptionalInt.of(out[0]) : OptionalInt.empty();
  }

  public int getIntOrDefault(String key, int fallback) {
    return getInt(key).orElse(fallback);
  }

  public boolean set(String key, int value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, int value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_int32(h, cString(key), value, expiry.bits));
  }

  /** Reads int64, returning empty when the key is missing. */
  public OptionalLong getLong(String key) {
    long[] out = new long[1];
    return access(h -> LIB.mhkv_store_get_int64(h, cString(key), out))
      ? OptionalLong.of(out[0]) : OptionalLong.empty();
  }

  public long getLongOrDefault(String key, long fallback) {
    return getLong(key).orElse(fallback);
  }

  public boolean set(String key, long value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, long value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_int64(h, cString(key), value, expiry.bits));
  }

  /** Reads uint32, returning empty when the key is missing. */
  public OptionalLong getUInt(String key) {
    int[] out = new int[1];
    return access(h -> LIB.mhkv_store_get_uint32(h, cString(key), out))
      ? OptionalLong.of(Integer.toUnsignedLong(out[0])) : OptionalLong.empty();
  }

  public long getUIntOrDefault(String key, long fallback) {
    return getUInt(key).orElse(fallback);
  }

  public boolean setUInt(String key, long value) {
    return setUInt(key, value, Expiry.DEFAULT);
  }

  public boolean setUInt(String key, long value, Expiry expiry) {
    if (value < 0 || value > 0xffff_ffffL) return false;
    return access(h -> LIB.mhkv_store_set_uint32(h, cString(key), (int) value, expiry.bits));
  }

  /** Reads uint64, returning empty when the key is missing. */
  public Optional<BigInteger> getULong(String key) {
    long[] out = new long[1];
    return access(h -> LIB.mhkv_store_get_uint64(h, cString(key), out))
      ? Optional.of(new BigInteger(Long.toUnsignedString(out[0]))) : Optional.empty();
  }

  public BigInteger getULongOrDefault(String key, BigInteger fallback) {
    return getULong(key).orElse(fallback);
  }

  public boolean setULong(String key, BigInteger value) {
    return setULong(key, value, Expiry.DEFAULT);
  }

  public boolean setULong(String key, BigInteger value, Expiry expiry) {
    if (value.signum() < 0 || value.bitLength() > 64) return false;
    return access(h -> LIB.mhkv_store_set_uint64(h, cString(key), value.longValue(), expiry.bits));
  }

  /** Reads float, returning empty when the key is missing. */
  public Optional<Float> getFloat(String key) {
    float[] out = new float[1];
    return access(h -> LIB.mhkv_store_get_float(h, cString(key), out))
      ? Optional.of(out[0]) : Optional.empty();
  }

  public float getFloatOrDefault(String key, float fallback) {
    return getFloat(key).orElse(fallback);
  }

  public boolean set(String key, float value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, float value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_float(h, cString(key), value, expiry.bits));
  }

  /** Reads double, returning empty when the key is missing. */
  public OptionalDouble getDouble(String key) {
    double[] out = new double[1];
    return access(h -> LIB.mhkv_store_get_double(h, cString(key), out))
      ? OptionalDouble.of(out[0]) : OptionalDouble.empty();
  }

  public double getDoubleOrDefault(String key, double fallback) {
    return getDouble(key).orElse(fallback);
  }

  public boolean set(String key, double value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, double value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_double(h, cString(key), value, expiry.bits));
  }

  /** Reads bytes, returning empty when the key is missing. */
  public Optional<byte[]> getBytes(String key) {
    byte[] name = cString(key);
    return Optional.ofNullable(access(h -> readBytes((buffer, size) ->
      LIB.mhkv_store_get_bytes(h, name, buffer, size))));
  }

  public byte[] getBytesOrDefault(String key, byte[] fallback) {
    return getBytes(key).orElse(fallback);
  }

  public boolean set(String key, byte[] value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, byte[] value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_bytes(h, cString(key), Objects.requireNonNull(value), expiry.bits));
  }

  /** Reads string, returning empty when the key is missing. */
  public Optional<String> getString(String key) {
    return getBytes(key).map(Native::utf8);
  }

  public String getStringOrDefault(String key, String fallback) {
    return getString(key).orElse(fallback);
  }

  public boolean set(String key, String value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, String value, Expiry expiry) {
    return set(key, value.getBytes(StandardCharsets.UTF_8), expiry);
  }

  /** Reads strings, returning empty when the key is missing. */
  public Optional<List<String>> getStrings(String key) {
    byte[] name = cString(key);
    return Optional.ofNullable(access(h -> readBytes((buffer, size) ->
      LIB.mhkv_store_get_strings(h, name, buffer, size, new long[1]))))
      .map(bytes -> List.copyOf(unpack(bytes, new ArrayList<>())));
  }

  public List<String> getStringsOrDefault(String key, List<String> fallback) {
    return getStrings(key).orElse(fallback);
  }

  public boolean set(String key, List<String> value) {
    return set(key, value, Expiry.DEFAULT);
  }

  public boolean set(String key, List<String> value, Expiry expiry) {
    return access(h -> LIB.mhkv_store_set_strings(h, cString(key), pack(value), expiry.bits));
  }

  public long count() { return access(LIB::mhkv_store_count); }

  public boolean contains(String key) { return access(h -> LIB.mhkv_store_contains(h, cString(key))); }

  /** Length of the UTF-8 or byte value, without copying it. */
  public OptionalLong valueSize(String key) {
    long[] size = new long[1];
    return access(h -> LIB.mhkv_store_value_size(h, cString(key), size))
      ? OptionalLong.of(size[0]) : OptionalLong.empty();
  }

  public Set<String> keys() { return keysUnder(""); }

  public Set<String> keysUnder(String prefix) { return keysUnder(prefix, "."); }

  /** Includes the prefix itself and its descendants, with their full names. */
  public Set<String> keysUnder(String prefix, String separator) {
    byte[] name = cString(prefix);
    byte[] split = cString(separator);
    return Set.copyOf(unpack(access(h -> readBytes((buffer, size) -> {
      LIB.mhkv_store_keys_under(h, name, split, buffer, size, new long[1]);
      return true;
    })), new ArrayList<>()));
  }

  public boolean remove(String key) { return access(h -> LIB.mhkv_store_remove(h, cString(key))); }

  public void removeAll(Iterable<String> keys) {
    perform(h -> LIB.mhkv_store_remove_many(h, pack(keys)));
  }

  public void removeUnder(String prefix) { removeUnder(prefix, "."); }

  public void removeUnder(String prefix, String separator) {
    perform(h -> LIB.mhkv_store_remove_under(h, cString(prefix), cString(separator)));
  }

  public void clear() { clear(false); }

  public void clear(boolean keepCapacity) {
    perform(h -> LIB.mhkv_store_remove_all(h, keepCapacity));
  }

  /** Copies all values, replacing matching keys. */
  public long importAll(MMKVStore source) {
    return source.access(from -> access(to -> LIB.mhkv_store_import_all(to, from)));
  }

  public <T> Optional<T> get(Key<T> key) {
    return key.converter().read(this, key.name());
  }

  public <T> T getOrDefault(Key<T> key, T fallback) { return get(key).orElse(fallback); }

  public <T> T get(DefaultedKey<T> key) {
    return key.converter().read(this, key.name()).orElse(key.defaultValue());
  }

  public <T> boolean set(StoreKey<T> key, T value) { return set(key, value, Expiry.DEFAULT); }

  public <T> boolean set(StoreKey<T> key, T value, Expiry expiry) {
    return key.converter().write(this, key.name(), Objects.requireNonNull(value), expiry);
  }

  public boolean contains(StoreKey<?> key) { return contains(key.name()); }
  public boolean remove(StoreKey<?> key) { return remove(key.name()); }

  /**
   * Runs the block synchronously, batching changes until the outermost lock returns.
   * As in Swift, an unavailable store still runs the block but rejects its operations.
   */
  public <R> R withExclusiveLock(Function<MMKVStore, R> block) {
    // Keep the native frame on the stack for the whole block, including on virtual threads.
    // Deliver exceptions only after returning from C.
    class Body implements Runnable {
      R result;
      Throwable failure;
      boolean ran;

      @Override public void run() {
        ran = true;
        try {
          result = block.apply(MMKVStore.this);
        } catch (Throwable error) {
          failure = error;
        }
      }
    }
    var body = new Body();
    perform(h -> LIB.mhkv_store_with_exclusive_lock(h, body));
    if (!body.ran) throw new IllegalStateException("Missing lock callback");
    if (body.failure instanceof RuntimeException exception) throw exception;
    if (body.failure instanceof Error error) throw error;
    if (body.failure != null) throw new IllegalStateException(body.failure);
    return body.result;
  }

  public void runWithExclusiveLock(Consumer<MMKVStore> block) {
    withExclusiveLock(s -> { block.accept(s); return null; });
  }

  /** Skips the block when access is unavailable. The block must return a non-null result. */
  public <R> Optional<R> tryWithExclusiveLock(Function<MMKVStore, R> block) {
    return withExclusiveLock(store -> {
      // A recursive acquisition distinguishes an unavailable store from a successful lock.
      if (!access(LIB::mhkv_store_lock_exclusive)) return Optional.empty();
      try {
        return Optional.of(block.apply(store));
      } finally {
        if (!access(LIB::mhkv_store_unlock_exclusive)) {
          throw new IllegalStateException("Exclusive lock released on a different thread");
        }
      }
    });
  }

  /** Reads and replaces a value under one lock, using the store's default expiry. */
  public <T> boolean update(DefaultedKey<T> key, UnaryOperator<T> transform) {
    return update(key, Expiry.DEFAULT, transform);
  }

  public <T> boolean update(DefaultedKey<T> key, Expiry expiry, UnaryOperator<T> transform) {
    return tryWithExclusiveLock(s -> s.set(key, transform.apply(s.get(key)), expiry)).orElse(false);
  }

  /** Returning an empty optional removes the key. */
  public <T> boolean update(Key<T> key, UnaryOperator<Optional<T>> transform) {
    return update(key, Expiry.DEFAULT, transform);
  }

  public <T> boolean update(Key<T> key, Expiry expiry, UnaryOperator<Optional<T>> transform) {
    return tryWithExclusiveLock(s -> {
      var next = transform.apply(s.get(key));
      if (next.isEmpty()) return !s.contains(key) || s.remove(key);
      return s.set(key, next.get(), expiry);
    }).orElse(false);
  }

  /** Listens on the thread that made or noticed each change. Close the result to unsubscribe. */
  public Subscription subscribe(Consumer<ChangeBatch> listener) {
    return listen(listener, cb -> access(h -> LIB.mhkv_store_subscribe(h, cb)));
  }

  public Subscription subscribe(String key, Consumer<ChangeBatch> listener) {
    return listen(listener, cb -> access(h -> LIB.mhkv_store_subscribe_key(h, cString(key), cb)));
  }

  public Subscription subscribe(StoreKey<?> key, Consumer<ChangeBatch> listener) {
    return subscribe(key.name(), listener);
  }

  public Subscription subscribeUnder(String prefix, Consumer<ChangeBatch> listener) {
    return subscribeUnder(prefix, ".", listener);
  }

  public Subscription subscribeUnder(String prefix, String separator, Consumer<ChangeBatch> listener) {
    return listen(listener, cb -> access(h ->
      LIB.mhkv_store_subscribe_under(h, cString(prefix), cString(separator), cb)));
  }

  private Subscription listen(Consumer<ChangeBatch> listener, ToLongFunction<ChangeCallback> register) {
    Objects.requireNonNull(listener);
    var sub = Subscription.receiving(receiver, owner -> register.applyAsLong((address, kind, reason, external, packed) ->
      callback(() -> {
        if (reason == MHKV_WHOLE_STORE_REASON_CLOSED) owner.close();
        listener.accept(copyBatch(this, kind, reason, external, packed));
      })));
    // A closed store tells its listeners nothing, so let go of this one.
    if (isClosed()) sub.close();
    return sub;
  }

  /** Delivers the current value immediately and again on each candidate change. */
  public <T> Subscription observe(Key<T> key, Consumer<Optional<T>> listener) {
    return observe(key, () -> listener.accept(get(key)));
  }

  public <T> Subscription observe(DefaultedKey<T> key, Consumer<T> listener) {
    return observe(key, () -> listener.accept(get(key)));
  }

  private Subscription observe(StoreKey<?> key, Runnable action) {
    var sub = subscribe(key, batch -> action.run());
    try {
      action.run();
      return sub;
    } catch (Throwable error) {
      sub.close();
      throw error;
    }
  }

  public void checkForExternalChanges() { perform(LIB::mhkv_store_check_for_external_changes); }

  private void receiveChangeMessage(byte[] message) {
    perform(h -> LIB.mhkv_store_receive_change_message(h, message));
  }

  /** A fresh subscription per subscriber. Pending changes merge by kind, as in Swift. */
  public Flow.Publisher<ChangeBatch> changes() { return changes(BufferingPolicy.merging()); }

  public Flow.Publisher<ChangeBatch> changes(BufferingPolicy policy) {
    return StorePublisher.changes(this, policy);
  }

  /** Publishes the current value on demand, skipping intermediate values if the reader falls behind. */
  public <T> Flow.Publisher<Optional<T>> values(Key<T> key) {
    return values(List.of(key), store -> store.get(key));
  }

  public <T> Flow.Publisher<T> values(DefaultedKey<T> key) {
    return values(List.of(key), store -> store.get(key));
  }

  /** Reads the watched keys together under exclusive access. The result must be non-null. */
  public <T> Flow.Publisher<T> values(
    List<? extends StoreKey<?>> keys, Function<MMKVStore, T> read
  ) {
    return StorePublisher.values(this, keys, read);
  }

  public long byteSize() { return access(LIB::mhkv_store_byte_size); }
  public long usedByteSize() { return access(LIB::mhkv_store_used_byte_size); }
  public void trim() { perform(LIB::mhkv_store_trim); }
  public void releaseMemory() { perform(LIB::mhkv_store_release_memory); }

  /** Flushes to disk or throws MMKVException if durability could not be confirmed. */
  public void sync() { MMKVException.check(access(LIB::mhkv_store_sync)); }

  public boolean isExpiryEnabled() { return access(LIB::mhkv_store_is_expiry_enabled); }
  public void disableExpiry() { MMKVException.check(access(LIB::mhkv_store_disable_expiry)); }

  /** Use Encryption.NONE to decrypt the store. */
  public void rekey(Encryption encryption) {
    MMKVException.check(access(h -> LIB.mhkv_store_rekey(h, encryption.cipher, encryption.key)));
  }

  public void backUp(MMKVDirectory to) {
    MMKVException.check(access(h -> LIB.mhkv_store_back_up(h, to.bytes())));
  }

  public boolean restore(MMKVDirectory from) {
    return access(h -> booleanOut(out -> LIB.mhkv_store_restore(h, from.bytes(), out)));
  }

  /** Process-wide. A failure listener runs under the native lock and must not access stores. */
  public static Subscription subscribeToIntegrityFailures(Consumer<IntegrityFailure> listener) {
    Objects.requireNonNull(listener);
    return new Subscription(owner -> LIB.mhkv_subscribe_to_integrity_failures((id, kind) ->
      callback(() -> listener.accept(IntegrityFailure.of(id, kind)))));
  }
}
