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

  static byte[] pack(Iterable<String> values) {
    var result = new java.io.ByteArrayOutputStream();
    for (String value : values) result.writeBytes(cString(value));
    return result.toByteArray();
  }

  static java.util.List<String> unpack(byte[] bytes) {
    var list = new java.util.ArrayList<String>();
    int start = 0;
    for (int i = 0; i < bytes.length; i++) {
      if (bytes[i] == 0) {
        list.add(new String(bytes, start, i - start, StandardCharsets.UTF_8));
        start = i + 1;
      }
    }
    return java.util.List.copyOf(list);
  }
}
