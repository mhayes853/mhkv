package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.BuiltInConverter.boxed;

import java.math.BigInteger;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;

/** A non-null value's storage format. Use map to compose a domain type with an existing format. */
public interface Converter<T> {
  Optional<T> read(MMKVStore store, String key);
  boolean write(MMKVStore store, String key, T value, Expiry expiry);

  /** Conversion errors propagate. Only absent values produce an empty optional. */
  default <R> Converter<R> map(Function<T, R> decode, Function<R, T> encode) {
    return new Converter<>() {
      public Optional<R> read(MMKVStore store, String key) {
        return Converter.this.read(store, key).map(v -> Objects.requireNonNull(decode.apply(v)));
      }

      public boolean write(MMKVStore store, String key, R value, Expiry expiry) {
        return Converter.this.write(store, key, Objects.requireNonNull(encode.apply(value)), expiry);
      }
    };
  }

  Converter<Boolean> BOOLEAN = new BuiltInConverter<>(MMKVStore::getBoolean, MMKVStore::set);
  Converter<Integer> INT =
    new BuiltInConverter<>((store, key) -> boxed(store.getInt(key)), MMKVStore::set);
  Converter<Long> LONG =
    new BuiltInConverter<>((store, key) -> boxed(store.getLong(key)), MMKVStore::set);
  Converter<Long> UINT =
    new BuiltInConverter<>((store, key) -> boxed(store.getUInt(key)), MMKVStore::setUInt);
  Converter<BigInteger> ULONG = new BuiltInConverter<>(MMKVStore::getULong, MMKVStore::setULong);
  Converter<Float> FLOAT = new BuiltInConverter<>(MMKVStore::getFloat, MMKVStore::set);
  Converter<Double> DOUBLE =
    new BuiltInConverter<>((store, key) -> boxed(store.getDouble(key)), MMKVStore::set);
  Converter<byte[]> BYTES = new BuiltInConverter<>(MMKVStore::getBytes, MMKVStore::set);
  Converter<String> STRING = new BuiltInConverter<>(MMKVStore::getString, MMKVStore::set);
  Converter<List<String>> STRINGS = new BuiltInConverter<>(MMKVStore::getStrings, MMKVStore::set);
}
