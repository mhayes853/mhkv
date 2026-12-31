package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

class InteropTest {
  @Test void sameProcessAsKotlin(@TempDir Path path) {
    var dir = new io.github.mhayes853.mhkv.MMKVDirectory(path.toString());
    var mode = io.github.mhayes853.mhkv.Mode.SingleProcess;
    var events = new ArrayList<ChangeBatch>();
    try (var store = MMKVStore.open(path, Mode.SINGLE_PROCESS);
         var other = io.github.mhayes853.mhkv.MMKVStore.Companion.open(dir, mode, b -> kotlin.Unit.INSTANCE)) {
      store.subscribe("count", events::add);
      assertTrue(other.set("count", 42, null));
      assertEquals(42, events.get(0).get(Key.ofInt("count", 0)));
      assertTrue(store.set("user", "日本語"));
      assertEquals("日本語", other.getString("user"));
    }
    assertEquals(ChangeBatch.Reason.CLOSED, ((ChangeBatch.WholeStore) events.get(1)).reason());
  }

  @Test
  @EnabledIfEnvironmentVariable(named = "MHKV_INTEROP_DIRECTORY", matches = ".+")
  void swiftRoundTrip() {
    for (boolean encrypted : List.of(false, true)) {
      Path dir = Path.of(System.getenv("MHKV_INTEROP_DIRECTORY"));
      var builder = MMKVConfiguration.builder(dir, Mode.SINGLE_PROCESS);
      if (encrypted) builder.encryption(Encryption.aes256("interop-secret"));
      String suffix = encrypted ? "-encrypted" : "";
      try (var swift = MMKVStore.open(builder.id("written-by-swift" + suffix).build());
           var java = MMKVStore.open(builder.id("written-by-java" + suffix).build())) {
        java.clear();
        verify(swift);
        write(java);
      }
    }
  }

  @Test void allTypesWithoutSwift() {
    try (var store = MMKVStore.openTemporary()) {
      write(store);
      verify(store);
    }
  }

  private static final BigInteger MAX_UINT64 = BigInteger.ONE.shiftLeft(64).subtract(BigInteger.ONE);
  private static final byte[] BYTES = {0, 1, 2, -2, -1};

  private void write(MMKVStore store) {
    assertTrue(store.set("bool", true));
    assertTrue(store.set("int32", Integer.MIN_VALUE));
    assertTrue(store.setUInt("uint32", 0xffff_ffffL));
    assertTrue(store.set("int64", Long.MIN_VALUE));
    assertTrue(store.setULong("uint64", MAX_UINT64));
    assertTrue(store.set("float", 1.5f));
    assertTrue(store.set("double", Math.PI));
    assertTrue(store.set("string", "blob ✓ 日本語"));
    assertTrue(store.set("empty", ""));
    assertTrue(store.set("bytes", BYTES));
    assertTrue(store.set("strings", List.of("a", "", "ç")));
    assertTrue(store.set("number", 42.0));
    assertEquals(12, store.count());
  }

  private void verify(MMKVStore store) {
    assertEquals(12, store.count());
    assertTrue(store.get(Key.ofBoolean("bool")).orElseThrow());
    assertEquals(Integer.MIN_VALUE, store.get(Key.ofInt("int32")).orElseThrow());
    assertEquals(0xffff_ffffL, store.get(Key.ofUInt("uint32")).orElseThrow());
    assertEquals(Long.MIN_VALUE, store.get(Key.ofLong("int64")).orElseThrow());
    assertEquals(MAX_UINT64, store.get(Key.ofULong("uint64")).orElseThrow());
    assertEquals(1.5f, store.get(Key.ofFloat("float")).orElseThrow());
    assertEquals(Math.PI, store.get(Key.ofDouble("double")).orElseThrow());
    assertEquals("blob ✓ 日本語", store.get(Key.ofString("string")).orElseThrow());
    assertEquals("", store.getString("empty").orElseThrow());
    assertArrayEquals(BYTES, store.get(Key.ofBytes("bytes")).orElseThrow());
    assertEquals(List.of("a", "", "ç"), store.get(Key.ofStrings("strings")).orElseThrow());
    assertEquals(42.0, store.getDouble("number").orElseThrow());
  }
}
