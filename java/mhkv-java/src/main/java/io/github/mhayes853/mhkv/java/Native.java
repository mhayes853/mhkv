package io.github.mhayes853.mhkv.java;

import io.github.mhayes853.mhkv.jni.MHKVNativeLibrary;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.function.BiPredicate;

final class Native {
  static final MHKVNativeLibrary LIB = new MHKVNativeLibrary();

  private Native() {}

  static byte[] cString(String value) {
    if (value.indexOf('\0') >= 0) throw new IllegalArgumentException("Embedded NUL");
    return (value + '\0').getBytes(StandardCharsets.UTF_8);
  }

  static String utf8(byte[] bytes) {
    return new String(bytes, StandardCharsets.UTF_8);
  }

  static double seconds(Duration duration) {
    return duration.getSeconds() + duration.getNano() / 1e9;
  }

  // A concurrent writer can grow the value again between any two calls.
  static byte[] readBytes(BiPredicate<byte[], long[]> read) {
    long[] size = new long[1];
    byte[] buffer = new byte[256];
    while (read.test(buffer, size)) {
      int length = Math.toIntExact(size[0]);
      if (length == buffer.length) return buffer;
      if (length < buffer.length) return Arrays.copyOf(buffer, length);
      buffer = new byte[length];
    }
    return null;
  }
}
