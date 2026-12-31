package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.MMKVException.check;
import static io.github.mhayes853.mhkv.java.Native.*;

import java.nio.file.Path;
import java.util.Objects;

/** Directory operations work without opening stores. Close all handles before removing a store. */
public record MMKVDirectory(Path path) {
  public MMKVDirectory { Objects.requireNonNull(path); }

  public static MMKVDirectory temporary() {
    return new MMKVDirectory(MMKVConfiguration.temporary().build().directory());
  }

  byte[] bytes() { return cString(path.toString()); }

  public boolean containsStore(String id) {
    return LIB.mhkv_directory_contains_store(bytes(), cString(id));
  }

  public boolean isStoreValid(String id) {
    return LIB.mhkv_directory_is_store_valid(bytes(), cString(id));
  }

  public boolean removeStore(String id) {
    boolean[] removed = new boolean[1];
    check(LIB.mhkv_directory_remove_store(bytes(), cString(id), removed));
    return removed[0];
  }

  public long removeAllStores() {
    long[] count = new long[1];
    check(LIB.mhkv_directory_remove_all_stores(bytes(), count));
    return count[0];
  }

  public boolean backUpStore(String id, MMKVDirectory to) {
    boolean[] copied = new boolean[1];
    check(LIB.mhkv_directory_back_up_store(bytes(), cString(id), to.bytes(), copied));
    return copied[0];
  }

  public long backUpAllStores(MMKVDirectory to) {
    long[] count = new long[1];
    check(LIB.mhkv_directory_back_up_all_stores(bytes(), to.bytes(), count));
    return count[0];
  }

  public boolean restoreStore(String id, MMKVDirectory from) {
    boolean[] restored = new boolean[1];
    check(LIB.mhkv_directory_restore_store(bytes(), cString(id), from.bytes(), restored));
    return restored[0];
  }

  public long restoreAllStores(MMKVDirectory from) {
    long[] count = new long[1];
    check(LIB.mhkv_directory_restore_all_stores(bytes(), from.bytes(), count));
    return count[0];
  }
}
