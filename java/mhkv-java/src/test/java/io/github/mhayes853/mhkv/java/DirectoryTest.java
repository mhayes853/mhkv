package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import static io.github.mhayes853.mhkv.java.ConfigurationTest.fails;

import java.nio.file.Files;
import java.time.Instant;

class DirectoryTest {
  @Test void maintenanceAndBackups(@TempDir Path root) {
    var dir = new MMKVDirectory(root.resolve("live"));
    var backup = new MMKVDirectory(root.resolve("backup"));
    var config = MMKVConfiguration.builder(dir.path(), Mode.SINGLE_PROCESS).id("prefs").build();
    try (var store = MMKVStore.open(config)) {
      store.set("n", 1, Expiry.at(Instant.now().plusSeconds(300)));
      assertTrue(store.isExpiryEnabled());
      store.disableExpiry();
      assertFalse(store.isExpiryEnabled());
      store.set("large", new byte[1_000_000]);
      long size = store.byteSize();
      store.remove("large");
      store.trim();
      assertTrue(store.byteSize() < size);
      assertTrue(store.usedByteSize() > 0);
      store.sync();
      store.releaseMemory();
      store.backUp(backup);
      store.set("n", 2);
      assertTrue(store.restore(backup));
      assertEquals(1, store.getInt("n").orElseThrow());
      fails(Status.STORE_IS_OPEN, () -> dir.removeStore("prefs"));
      fails(Status.STORES_ARE_OPEN, dir::removeAllStores);
    }
    assertTrue(dir.containsStore("prefs"));
    assertTrue(dir.isStoreValid("prefs"));
    assertTrue(dir.backUpStore("prefs", backup));
    assertEquals(1, dir.backUpAllStores(backup));
    assertTrue(dir.removeStore("prefs"));
    assertTrue(dir.restoreStore("prefs", backup));
    assertEquals(1, dir.removeAllStores());
    assertEquals(1, dir.restoreAllStores(backup));
    try (var store = MMKVStore.open(config)) {
      assertEquals(1, store.getIntOrDefault("n", 0));
      store.rekey(Encryption.aes128("secret"));
    }
    try (var store = MMKVStore.open(MMKVConfiguration.builder(dir.path(), Mode.SINGLE_PROCESS)
        .id("prefs").encryption(Encryption.aes128("secret")).build())) {
      store.rekey(Encryption.NONE);
      assertEquals(1, store.getIntOrDefault("n", 0));
    }
  }

  @Test void backupFailures(@TempDir Path root) throws Exception {
    var dir = new MMKVDirectory(root.resolve("live"));
    var backup = new MMKVDirectory(root.resolve("backup"));
    var file = new MMKVDirectory(Files.createFile(root.resolve("file")));
    var bad = new MMKVDirectory(file.path().resolve("invalid"));
    try (var store = MMKVStore.open(dir.path(), Mode.SINGLE_PROCESS)) {
      store.set("key", 1);
      fails(Status.DIRECTORY_UNREADABLE, file::removeAllStores);
      fails(Status.BACKUP_IS_STORE_DIRECTORY, () -> store.backUp(dir));
      fails(Status.BACKUP_FAILED, () -> store.backUp(file));
      fails(Status.STORES_NOT_BACKED_UP, () -> dir.backUpAllStores(file));
      store.backUp(backup);
      fails(Status.RESTORE_FAILED, () -> bad.restoreStore(store.configuration().id(), backup));
      fails(Status.STORES_NOT_RESTORED, () -> bad.restoreAllStores(backup));
    }
    var config = MMKVConfiguration.builder(dir.path(), Mode.SINGLE_PROCESS).readOnly(true).build();
    try (var store = MMKVStore.open(config)) {
      assertFalse(store.set("key", 2));
      fails(Status.REKEY_FAILED, () -> store.rekey(Encryption.aes128("key")));
      fails(Status.DISABLE_EXPIRY_FAILED, store::disableExpiry);
      fails(Status.RESTORE_FAILED, () -> store.restore(backup));
    }
  }

  @Test void reportsStoreState(@TempDir Path root) {
    var store = MMKVStore.open(root, Mode.MULTI_PROCESS);
    store.suspend();
    fails(Status.STORE_IS_SUSPENDED, store::sync);
    store.close();
    fails(Status.STORE_IS_CLOSED, store::sync);
  }
}
