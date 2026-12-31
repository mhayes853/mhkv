package io.github.mhayes853.mhkv.java;

import static io.github.mhayes853.mhkv.java.Native.*;
import static io.github.mhayes853.mhkv.jni.MHKVConstants.*;

import java.nio.file.Path;
import java.time.Duration;
import java.util.Objects;
import java.util.Optional;

/** Immutable options for opening a store. The first opener selects the shared settings. */
public final class MMKVConfiguration {
  public enum Recovery {
    DISCARD(MHKV_RECOVERY_DISCARD), RECOVER(MHKV_RECOVERY_RECOVER);
    final int code;
    Recovery(int code) { this.code = code; }
  }

  public enum FileProtection {
    COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION(MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION),
    NONE(MHKV_FILE_PROTECTION_NONE), UNCHANGED(MHKV_FILE_PROTECTION_UNCHANGED);
    final int code;
    FileProtection(int code) { this.code = code; }
  }

  private final Path directory;
  private final Mode mode;
  private final String id;
  private final boolean readOnly;
  private final Encryption encryption;
  private final long expectedCapacity;
  private final Duration opportunisticCompaction;
  private final Recovery recovery;
  private final FileProtection fileProtection;
  private final boolean compareBeforeSet;
  private final long itemSizeLimit;
  private final Expiry defaultExpiry;
  private final ExternalChanges externalChanges;

  private MMKVConfiguration(Builder builder) {
    directory = builder.directory;
    mode = builder.mode;
    id = builder.id;
    readOnly = builder.readOnly;
    encryption = builder.encryption;
    expectedCapacity = builder.expectedCapacity;
    opportunisticCompaction = builder.opportunisticCompaction;
    recovery = builder.recovery;
    fileProtection = builder.fileProtection;
    compareBeforeSet = builder.compareBeforeSet;
    itemSizeLimit = builder.itemSizeLimit;
    defaultExpiry = builder.defaultExpiry;
    externalChanges = builder.externalChanges;
  }

  public Path directory() { return directory; }
  public Mode mode() { return mode; }
  public String id() { return id; }
  public boolean readOnly() { return readOnly; }
  public Encryption encryption() { return encryption; }
  public long expectedCapacity() { return expectedCapacity; }
  /** Empty when the store only compacts on demand. */
  public Optional<Duration> opportunisticCompaction() {
    return Optional.ofNullable(opportunisticCompaction);
  }
  public Recovery recovery() { return recovery; }
  public FileProtection fileProtection() { return fileProtection; }
  public boolean compareBeforeSet() { return compareBeforeSet; }
  public long itemSizeLimit() { return itemSizeLimit; }
  public Expiry defaultExpiry() { return defaultExpiry; }
  public ExternalChanges externalChanges() { return externalChanges; }

  public static Builder builder(Path directory, Mode mode) { return new Builder(directory, mode); }

  /** A single-process configuration with a fresh directory under the system temporary directory. */
  public static Builder temporary() {
    long config = LIB.mhkv_configuration_create_temporary();
    try {
      byte[] path = readBytes((buffer, length) -> {
        LIB.mhkv_configuration_directory(config, buffer, length);
        length[0]++; // The path needs room for the trailing NUL.
        return true;
      });
      return builder(Path.of(new String(path, 0, path.length - 1, java.nio.charset.StandardCharsets.UTF_8)), Mode.SINGLE_PROCESS);
    } finally {
      LIB.mhkv_configuration_destroy(config);
    }
  }

  long open() {
    long config = LIB.mhkv_configuration_create(cString(directory.toString()), mode.code);
    try {
      LIB.mhkv_configuration_set_id(config, cString(id));
      LIB.mhkv_configuration_set_read_only(config, readOnly);
      LIB.mhkv_configuration_set_encryption(config, encryption.cipher, encryption.key());
      LIB.mhkv_configuration_set_expected_capacity(config, expectedCapacity);
      if (opportunisticCompaction != null) {
        LIB.mhkv_configuration_set_opportunistic_compaction(config, seconds(opportunisticCompaction));
      }
      LIB.mhkv_configuration_set_recovery(config, recovery.code);
      LIB.mhkv_configuration_set_file_protection(config, fileProtection.code);
      LIB.mhkv_configuration_set_compare_before_set(config, compareBeforeSet);
      LIB.mhkv_configuration_set_item_size_limit(config, itemSizeLimit);
      LIB.mhkv_configuration_set_default_expiry(config, defaultExpiry.bits);
      LIB.mhkv_configuration_set_external_changes(config, externalChanges.bits);
      long[] store = new long[1];
      MMKVException.check(LIB.mhkv_store_open(config, store));
      return store[0];
    } finally {
      LIB.mhkv_configuration_destroy(config);
    }
  }

  /** Reusable builder. Capacity and item limits are in bytes, with zero selecting the store default. */
  public static final class Builder {
    private final Path directory;
    private final Mode mode;
    private String id = "mmkv.default";
    private boolean readOnly;
    private Encryption encryption = Encryption.NONE;
    private long expectedCapacity;
    private Duration opportunisticCompaction;
    private Recovery recovery = Recovery.DISCARD;
    private FileProtection fileProtection = FileProtection.COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION;
    private boolean compareBeforeSet;
    private long itemSizeLimit;
    private Expiry defaultExpiry = Expiry.NEVER;
    private ExternalChanges externalChanges = ExternalChanges.DEFAULT;

    private Builder(Path directory, Mode mode) {
      this.directory = Objects.requireNonNull(directory);
      this.mode = Objects.requireNonNull(mode);
    }

    /** Names the store inside its directory. Defaults to {@code mmkv.default}. */
    public Builder id(String value) {
      id = Objects.requireNonNull(value);
      return this;
    }

    /** All handles to an open store must agree on this setting. */
    public Builder readOnly(boolean value) {
      readOnly = value;
      return this;
    }

    /** Selects the cipher and key for opening the store. Use rekey to change them later. */
    public Builder encryption(Encryption value) {
      encryption = Objects.requireNonNull(value);
      return this;
    }

    /** Initial file size in bytes. Zero selects one memory page. */
    public Builder expectedCapacity(long value) {
      if (value < 0) throw new IllegalArgumentException("Negative byte count");
      expectedCapacity = value;
      return this;
    }

    /** Also compact after this much idle time on writable single-process stores. */
    public Builder opportunisticCompaction(Duration value) {
      opportunisticCompaction = Objects.requireNonNull(value);
      return this;
    }

    /** Selects how to handle a failed integrity check. */
    public Builder recovery(Recovery value) {
      recovery = Objects.requireNonNull(value);
      return this;
    }

    /** Sets file protection on supported platforms when opening a writable store. */
    public Builder fileProtection(FileProtection value) {
      fileProtection = Objects.requireNonNull(value);
      return this;
    }

    /** Skip identical writes when encryption and expiry are both disabled. */
    public Builder compareBeforeSet(boolean value) {
      compareBeforeSet = value;
      return this;
    }

    /** Maximum key-value pair size in bytes. Zero leaves the size unlimited. */
    public Builder itemSizeLimit(long value) {
      if (value < 0) throw new IllegalArgumentException("Negative byte count");
      itemSizeLimit = value;
      return this;
    }

    /** Applies to future writes that omit expiry. Passing Expiry.DEFAULT fails at open. */
    public Builder defaultExpiry(Expiry value) {
      defaultExpiry = Objects.requireNonNull(value);
      return this;
    }

    /** Selects how multi-process stores detect writes from other processes. */
    public Builder externalChanges(ExternalChanges value) {
      externalChanges = Objects.requireNonNull(value);
      return this;
    }

    public MMKVConfiguration build() { return new MMKVConfiguration(this); }
  }
}
