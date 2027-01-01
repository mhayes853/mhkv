package io.github.mhayes853.mhkv.java;

import java.math.BigInteger;
import java.util.List;
import java.util.Objects;

/** A key read as an Optional. Applications can share these as static final fields. */
public record Key<T>(String name, Converter<T> converter) implements StoreKey<T> {
  public Key {
    Objects.requireNonNull(name);
    Objects.requireNonNull(converter);
  }

  public static <T> Key<T> of(String name, Converter<T> converter) {
    return new Key<>(name, converter);
  }

  public DefaultedKey<T> withDefault(T value) {
    return new DefaultedKey<>(name, converter, value);
  }

  public static Key<Boolean> ofBoolean(String name) {
    return of(name, Converter.BOOLEAN);
  }

  public static DefaultedKey<Boolean> ofBoolean(String name, boolean fallback) {
    return ofBoolean(name).withDefault(fallback);
  }

  public static Key<Integer> ofInt(String name) {
    return of(name, Converter.INT);
  }

  public static DefaultedKey<Integer> ofInt(String name, int fallback) {
    return ofInt(name).withDefault(fallback);
  }

  public static Key<Long> ofLong(String name) {
    return of(name, Converter.LONG);
  }

  public static DefaultedKey<Long> ofLong(String name, long fallback) {
    return ofLong(name).withDefault(fallback);
  }

  public static Key<Long> ofUInt(String name) {
    return of(name, Converter.UINT);
  }

  public static DefaultedKey<Long> ofUInt(String name, long fallback) {
    return ofUInt(name).withDefault(fallback);
  }

  public static Key<BigInteger> ofULong(String name) {
    return of(name, Converter.ULONG);
  }

  public static DefaultedKey<BigInteger> ofULong(String name, BigInteger fallback) {
    return ofULong(name).withDefault(fallback);
  }

  public static Key<Float> ofFloat(String name) {
    return of(name, Converter.FLOAT);
  }

  public static DefaultedKey<Float> ofFloat(String name, float fallback) {
    return ofFloat(name).withDefault(fallback);
  }

  public static Key<Double> ofDouble(String name) {
    return of(name, Converter.DOUBLE);
  }

  public static DefaultedKey<Double> ofDouble(String name, double fallback) {
    return ofDouble(name).withDefault(fallback);
  }

  public static Key<byte[]> ofBytes(String name) {
    return of(name, Converter.BYTES);
  }

  public static DefaultedKey<byte[]> ofBytes(String name, byte[] fallback) {
    return ofBytes(name).withDefault(fallback);
  }

  public static Key<String> ofString(String name) {
    return of(name, Converter.STRING);
  }

  public static DefaultedKey<String> ofString(String name, String fallback) {
    return ofString(name).withDefault(fallback);
  }

  public static Key<List<String>> ofStrings(String name) {
    return of(name, Converter.STRINGS);
  }

  public static DefaultedKey<List<String>> ofStrings(String name, List<String> fallback) {
    return ofStrings(name).withDefault(fallback);
  }
}
