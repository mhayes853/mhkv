package io.github.mhayes853.mhkv.java;

/** Common identity of a typed key, with or without a fallback. */
public sealed interface StoreKey<T> permits Key, DefaultedKey {
  String name();
  Converter<T> converter();
}
