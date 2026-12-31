package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.util.ArrayList;

class LoggingTest {
  @Test void logsFailuresAndReportsTheStoreId(@TempDir Path root) {
    var messages = new ArrayList<MMKVLog.Message>();
    var failures = new ArrayList<IntegrityFailure>();
    var initial = MMKVLog.minimumLevel();
    var sub = MMKVStore.subscribeToIntegrityFailures(failures::add);
    try {
      MMKVLog.setHandler(messages::add);
      MMKVLog.setMinimumLevel(MMKVLog.Level.ERROR);
      int rejected = 0;
      for (int i = 0; i < 5; i++) {
        var options = MMKVConfiguration.builder(root, Mode.SINGLE_PROCESS).id("store-" + i);
        try (var store = MMKVStore.open(options.encryption(Encryption.aes256("key")).build())) {
          assertTrue(store.set("value", 42));
        }
        try {
          MMKVStore.open(options.encryption(Encryption.aes256("other")).build()).close();
        } catch (MMKVException error) {
          assertEquals(Status.WRONG_ENCRYPTION_KEY, error.status());
          rejected++;
        }
      }
      assertTrue(rejected > 0);
      assertEquals(rejected, failures.size());
      assertTrue(failures.stream().allMatch(f -> f.storeId().startsWith("store-")
        && f.kind() == IntegrityFailure.Kind.WRONG_ENCRYPTION_KEY));
      assertTrue(messages.stream().anyMatch(m -> m.level() == MMKVLog.Level.ERROR
        && !m.text().isEmpty() && !m.function().isEmpty()));
    } finally {
      sub.close();
      sub.close();
      MMKVLog.setHandler(null);
      MMKVLog.setMinimumLevel(initial);
    }
  }
}
