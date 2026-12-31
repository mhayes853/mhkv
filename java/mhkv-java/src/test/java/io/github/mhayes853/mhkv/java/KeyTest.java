package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.util.UUID;

class KeyTest {
  @Test void fallbackDoesNotWrite() {
    try (var store = MMKVStore.openTemporary()) {
      var key = Key.ofInt("count");
      var count = key.withDefault(1);
      assertEquals(1, store.get(count));
      assertEquals(2, store.getOrDefault(key, 2));
      assertFalse(store.contains(key));
      assertTrue(store.set(count, 0));
      assertEquals(0, store.get(key).orElseThrow());
      assertTrue(store.remove(count));
      assertTrue(store.get(key).isEmpty());
    }
  }

  @Test void conversionsPreserveErrors() {
    try (var store = MMKVStore.openTemporary()) {
      var id = UUID.randomUUID();
      var key = Key.of("id", Converter.STRING.map(UUID::fromString, UUID::toString));
      assertTrue(store.set(key, id));
      assertEquals(id.toString(), store.getString("id").orElseThrow());
      assertEquals(id, store.get(key).orElseThrow());
      store.set("id", "invalid");
      assertThrows(IllegalArgumentException.class, () -> store.get(key.withDefault(id)));
    }
  }
}
