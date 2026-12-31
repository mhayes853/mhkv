package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.util.List;
import java.util.Set;
import java.math.BigInteger;
import java.time.Duration;

class ValueTest {
  @Test void missingEmptyAndLargeValues() {
    try (var store = MMKVStore.openTemporary()) {
      assertTrue(store.getInt("n").isEmpty());
      assertTrue(store.set("n", 0));
      assertEquals(0, store.getIntOrDefault("n", 9));
      assertTrue(store.set("empty", ""));
      assertEquals("", store.getStringOrDefault("empty", "fallback"));
      assertTrue(store.set("bytes", new byte[0]));
      assertArrayEquals(new byte[0], store.getBytes("bytes").orElseThrow());
      String text = "a\0✓".repeat(500);
      assertTrue(store.set("large", text));
      assertEquals(text, store.getString("large").orElseThrow());
      assertEquals(2500, store.valueSize("large").orElseThrow());
      var list = List.of("", "é".repeat(300), "");
      assertTrue(store.set("list", list));
      assertEquals(list, store.getStrings("list").orElseThrow());
      assertThrows(IllegalArgumentException.class, () -> store.set("bad", List.of("\0")));
      assertThrows(IllegalArgumentException.class, () -> store.contains("a\0b"));
      assertFalse(store.set("", 0));
      assertFalse(store.setUInt("n", 1L << 32));
      assertFalse(store.setULong("n", BigInteger.valueOf(-1)));
    }
  }

  @Test void keysAndRemoval() {
    try (var store = MMKVStore.openTemporary(); var copy = MMKVStore.openTemporary()) {
      for (String key : List.of("a", "a.b", "ab", "é", "e\u0301")) store.set(key, 42);
      assertEquals(Set.of("a", "a.b"), store.keysUnder("a"));
      assertEquals(5, copy.importAll(store));
      assertEquals(5, copy.keys().size());
      copy.removeUnder("a");
      copy.removeAll(List.of("é", "ab"));
      assertEquals(Set.of("e\u0301"), copy.keys());
      copy.clear();
      assertEquals(0, copy.count());
    }
  }

  @Test void rejectedWritesAndClosedReads() {
    var config = MMKVConfiguration.temporary().itemSizeLimit(100).build();
    var store = MMKVStore.open(config);
    assertFalse(store.set("large", new byte[200]));
    assertTrue(store.set("a", true, Expiry.after(Duration.ofHours(1))));
    store.close();
    assertTrue(store.getBoolean("a").isEmpty());
    assertFalse(store.set("a", false));
  }

  @Test void retriesEveryTimeTheValueGrows() {
    var result = Native.readBytes((buffer, length) -> {
      length[0] = buffer.length < 300 ? 300 : 500;
      return true;
    });
    assertEquals(500, result.length);
  }
}
