package io.github.mhayes853.mhkv.java;

import java.util.Optional;
import java.util.OptionalDouble;
import java.util.OptionalInt;
import java.util.OptionalLong;
import java.util.function.BiFunction;

/** Stores a value with one of the store's own accessors. */
record BuiltInConverter<T>(BiFunction<MMKVStore, String, Optional<T>> reader, Writer<T> writer)
    implements Converter<T> {
  interface Writer<T> {
    boolean write(MMKVStore store, String key, T value, Expiry expiry);
  }

  public Optional<T> read(MMKVStore store, String key) { return reader.apply(store, key); }

  public boolean write(MMKVStore store, String key, T value, Expiry expiry) {
    return writer.write(store, key, value, expiry);
  }

  static Optional<Integer> boxed(OptionalInt value) {
    return value.isPresent() ? Optional.of(value.getAsInt()) : Optional.empty();
  }

  static Optional<Long> boxed(OptionalLong value) {
    return value.isPresent() ? Optional.of(value.getAsLong()) : Optional.empty();
  }

  static Optional<Double> boxed(OptionalDouble value) {
    return value.isPresent() ? Optional.of(value.getAsDouble()) : Optional.empty();
  }
}
