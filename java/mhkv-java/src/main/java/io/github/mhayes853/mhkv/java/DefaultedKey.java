package io.github.mhayes853.mhkv.java;

import java.util.Objects;

/** A missing value reads as defaultValue without writing it to the store. */
public record DefaultedKey<T>(String name, Converter<T> converter, T defaultValue)
    implements StoreKey<T> {
  public DefaultedKey {
    Objects.requireNonNull(name);
    Objects.requireNonNull(converter);
    Objects.requireNonNull(defaultValue);
  }
}
