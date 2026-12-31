package io.github.mhayes853.mhkv.java;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;

import java.time.Duration;

class ConfigurationTest {
  @Test void settingsAreSnapshotsAndClosingIsShared(@TempDir Path dir) {
    var builder = MMKVConfiguration.builder(dir, Mode.MULTI_PROCESS).id("shared")
      .externalChanges(ExternalChanges.MANUAL);
    var config = builder.build();
    builder.id("other");
    assertEquals("shared", config.id());
    assertTrue(config.opportunisticCompaction().isEmpty());
    var idle = Duration.ofSeconds(5);
    assertEquals(idle, builder.opportunisticCompaction(idle).build().opportunisticCompaction().orElseThrow());
    var a = MMKVStore.open(config);
    try (var b = MMKVStore.open(config)) {
      a.suspend();
      assertTrue(b.isSuspended());
      b.resume();
      assertFalse(a.isSuspended());
    }
    assertTrue(a.isClosed());
    a.close();
  }

  static void fails(Status expected, org.junit.jupiter.api.function.Executable body) {
    var error = assertThrows(MMKVException.class, body);
    assertEquals(expected, error.status());
    assertEquals(expected.code(), error.code());
  }

  @Test void invalidConfigurations() {
    fails(Status.OPEN_FAILED, () -> MMKVStore.open(MMKVConfiguration.temporary().id("").build()));
    fails(Status.INVALID_ENCRYPTION_KEY, () -> MMKVStore.open(
      MMKVConfiguration.temporary().encryption(Encryption.aes128(new byte[17])).build()));
    fails(Status.INVALID_ARGUMENT, () -> MMKVStore.open(
      MMKVConfiguration.temporary().opportunisticCompaction(Duration.ZERO).build()));
    assertEquals(Status.UNKNOWN_ERROR, new MMKVException(999).status());
    for (var status : Status.values()) assertEquals(status, Status.of(status.code()));
  }
}
