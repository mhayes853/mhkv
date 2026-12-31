package io.github.mhayes853.mhkv.java.gson;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import com.google.gson.Gson;
import com.google.gson.JsonSyntaxException;
import com.google.gson.reflect.TypeToken;
import io.github.mhayes853.mhkv.java.*;
import java.util.List;

class GsonTest {
  record User(String name) {}

  @Test void supportsGenericTypes() {
    try (var store = MMKVStore.openTemporary()) {
      var type = new TypeToken<List<User>>() {};
      var key = Key.of("users", GsonConverter.of(new Gson(), type)).withDefault(List.of());
      var users = List.of(new User("Sam"));
      assertTrue(store.set(key, users));
      assertEquals(users, store.get(key));
      assertEquals("[{\"name\":\"Sam\"}]", store.getString("users").orElseThrow());
      store.set("users", "[");
      assertThrows(JsonSyntaxException.class, () -> store.get(key));
    }
  }
}
