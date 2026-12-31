package io.github.mhayes853.mhkv.jni;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

class MHKVNativeLibraryTest {
  private final MHKVNativeLibrary library = new MHKVNativeLibrary();

  @Test
  void hasEveryFunctionOfTheHeader() throws IOException {
    String header = Files.readString(Path.of(System.getProperty("mhkv.header")));
    TreeSet<String> declared = Pattern
      .compile("^(?!typedef)\\w.*?\\b(mhkv_\\w+)\\(", Pattern.MULTILINE)
      .matcher(header).results().map(match -> match.group(1))
      .collect(Collectors.toCollection(TreeSet::new));
    TreeSet<String> wrapped = Arrays.stream(MHKVNativeLibrary.class.getDeclaredMethods())
      .filter(method -> Modifier.isNative(method.getModifiers())).map(Method::getName)
      .collect(Collectors.toCollection(TreeSet::new));

    assertTrue(declared.size() > 80, "The header was not read.");
    assertEquals(declared, wrapped);
  }

  @Test
  void constantsMatchTheHeader() throws ReflectiveOperationException, IOException {
    var definitions = Files.readAllLines(Path.of(System.getProperty("mhkv.header")));
    int count = 0;
    for (String line : definitions) {
      if (!line.startsWith("#define MHKV_") || line.equals("#define MHKV_H")) continue;
      String[] parts = line.split(" ", 3);
      long value = Long.parseLong(parts[2].replaceAll("[()UL]", ""));
      assertEquals(value, MHKVConstants.class.getField(parts[1]).getLong(null), parts[1]);
      count++;
    }
    assertEquals(MHKVConstants.class.getFields().length, count);
    assertEquals(MHKVConstants.MHKV_ABI_VERSION, this.library.mhkv_abi_version());
  }

  @Test
  void worksWithoutKotlin() {
    assertThrows(ClassNotFoundException.class, () -> Class.forName("kotlin.Unit"));

    long store = this.openTemporary();
    byte[] key = cString("launches");
    List<String> calls = new ArrayList<>();
    long subscription = this.library.mhkv_store_subscribe(
      store, (batch, kind, reason, isExternal, keys) -> calls.add(new String(keys, StandardCharsets.UTF_8)));
    this.library.mhkv_store_with_exclusive_lock(store, () -> calls.add("locked"));
    assertTrue(this.library.mhkv_store_set_int32(store, key, 42, 0));
    this.library.mhkv_subscription_cancel(subscription);

    int[] value = new int[1];
    assertTrue(this.library.mhkv_store_get_int32(store, key, value));
    assertArrayEquals(new int[] {42}, value);
    assertEquals(List.of("locked", "launches\0"), calls);
    this.library.mhkv_store_close(store);
    this.library.mhkv_store_destroy(store);
  }

  private long openTemporary() {
    long configuration = this.library.mhkv_configuration_create_temporary();
    long[] store = new long[1];
    assertEquals(0, this.library.mhkv_store_open(configuration, store));
    this.library.mhkv_configuration_destroy(configuration);
    return store[0];
  }

  private static byte[] cString(String string) {
    return (string + "\0").getBytes(StandardCharsets.UTF_8);
  }
}
