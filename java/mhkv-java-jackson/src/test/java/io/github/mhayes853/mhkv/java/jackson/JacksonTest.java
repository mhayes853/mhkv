package io.github.mhayes853.mhkv.java.jackson;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.mhayes853.mhkv.java.*;
import java.util.List;

class JacksonTest {
  record User(String name) {}

  @Test void handlesGenericsAndPreservesDecodingFailures() {
    try (var store = MMKVStore.openTemporary()) {
      var mapper = new ObjectMapper();
      var type = new TypeReference<List<User>>() {};
      var key = Key.of("users", JacksonConverter.of(mapper, type)).withDefault(List.of());
      var users = List.of(new User("Sam"));
      assertTrue(store.set(key, users));
      assertEquals(users, store.get(key));
      assertEquals("[{\"name\":\"Sam\"}]", store.getString("users").orElseThrow());
      store.set("users", "[");
      assertNotNull(assertThrows(ConversionException.class, () -> store.get(key)).getCause());
    }
  }
}
