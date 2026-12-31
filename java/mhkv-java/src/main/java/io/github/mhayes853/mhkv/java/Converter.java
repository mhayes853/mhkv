package io.github.mhayes853.mhkv.java;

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

  Converter<Boolean> BOOLEAN = new Converter<>() {
    public Optional<Boolean> read(MMKVStore store, String key) {
      return store.getBoolean(key);
    }

    public boolean write(MMKVStore store, String key, Boolean value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<Integer> INT = new Converter<>() {
    public Optional<Integer> read(MMKVStore store, String key) {
      var value = store.getInt(key);
      return value.isPresent() ? Optional.of(value.orElseThrow()) : Optional.empty();
    }

    public boolean write(MMKVStore store, String key, Integer value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<Long> LONG = new Converter<>() {
    public Optional<Long> read(MMKVStore store, String key) {
      var value = store.getLong(key);
      return value.isPresent() ? Optional.of(value.orElseThrow()) : Optional.empty();
    }

    public boolean write(MMKVStore store, String key, Long value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<Long> UINT = new Converter<>() {
    public Optional<Long> read(MMKVStore store, String key) {
      var value = store.getUInt(key);
      return value.isPresent() ? Optional.of(value.orElseThrow()) : Optional.empty();
    }

    public boolean write(MMKVStore store, String key, Long value, Expiry expiry) {
      return store.setUInt(key, value, expiry);
    }
  };

  Converter<BigInteger> ULONG = new Converter<>() {
    public Optional<BigInteger> read(MMKVStore store, String key) {
      return store.getULong(key);
    }

    public boolean write(MMKVStore store, String key, BigInteger value, Expiry expiry) {
      return store.setULong(key, value, expiry);
    }
  };

  Converter<Float> FLOAT = new Converter<>() {
    public Optional<Float> read(MMKVStore store, String key) {
      return store.getFloat(key);
    }

    public boolean write(MMKVStore store, String key, Float value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<Double> DOUBLE = new Converter<>() {
    public Optional<Double> read(MMKVStore store, String key) {
      var value = store.getDouble(key);
      return value.isPresent() ? Optional.of(value.orElseThrow()) : Optional.empty();
    }

    public boolean write(MMKVStore store, String key, Double value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<byte[]> BYTES = new Converter<>() {
    public Optional<byte[]> read(MMKVStore store, String key) {
      return store.getBytes(key);
    }

    public boolean write(MMKVStore store, String key, byte[] value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<String> STRING = new Converter<>() {
    public Optional<String> read(MMKVStore store, String key) {
      return store.getString(key);
    }

    public boolean write(MMKVStore store, String key, String value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };

  Converter<List<String>> STRINGS = new Converter<>() {
    public Optional<List<String>> read(MMKVStore store, String key) {
      return store.getStrings(key);
    }

    public boolean write(MMKVStore store, String key, List<String> value, Expiry expiry) {
      return store.set(key, value, expiry);
    }
  };
}
