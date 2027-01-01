package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Objects;

/** Directory operations work without opening stores. Close all handles before removing a store. */
public record MMKVDirectory(Path path) {
  public MMKVDirectory { Objects.requireNonNull(path); }

  public static MMKVDirectory temporary() {
    long config = LIB.mhkv_configuration_create_temporary();
    try {
      byte[] path = readBytes((buffer, length) -> {
        LIB.mhkv_configuration_directory(config, buffer, length);
        length[0]++; // The path needs room for the trailing NUL.
        return true;
      });
      return new MMKVDirectory(Path.of(new String(path, 0, path.length - 1, StandardCharsets.UTF_8)));
    } finally {
      LIB.mhkv_configuration_destroy(config);
    }
  }

  byte[] bytes() { return cString(path.toString()); }

  public boolean containsStore(String id) {
    return LIB.mhkv_directory_contains_store(bytes(), cString(id));
  }

  public boolean isStoreValid(String id) {
    return LIB.mhkv_directory_is_store_valid(bytes(), cString(id));
  }

  public boolean removeStore(String id) {
    return booleanOut(out -> LIB.mhkv_directory_remove_store(bytes(), cString(id), out));
  }

  public long removeAllStores() {
    return longOut(out -> LIB.mhkv_directory_remove_all_stores(bytes(), out));
  }

  public boolean backUpStore(String id, MMKVDirectory to) {
    return booleanOut(out -> LIB.mhkv_directory_back_up_store(bytes(), cString(id), to.bytes(), out));
  }

  public long backUpAllStores(MMKVDirectory to) {
    return longOut(out -> LIB.mhkv_directory_back_up_all_stores(bytes(), to.bytes(), out));
  }

  public boolean restoreStore(String id, MMKVDirectory from) {
    return booleanOut(out -> LIB.mhkv_directory_restore_store(bytes(), cString(id), from.bytes(), out));
  }

  public long restoreAllStores(MMKVDirectory from) {
    return longOut(out -> LIB.mhkv_directory_restore_all_stores(bytes(), from.bytes(), out));
  }
}
