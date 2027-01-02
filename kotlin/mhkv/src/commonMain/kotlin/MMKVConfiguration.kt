package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.MHKV_ENCRYPTION_AES128
import io.github.mhayes853.mhkv.raw.MHKV_ENCRYPTION_AES256
import io.github.mhayes853.mhkv.raw.MHKV_EXTERNAL_CHANGES_DEFAULT
import io.github.mhayes853.mhkv.raw.MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION
import io.github.mhayes853.mhkv.raw.MHKV_FILE_PROTECTION_NONE
import io.github.mhayes853.mhkv.raw.MHKV_FILE_PROTECTION_UNCHANGED
import io.github.mhayes853.mhkv.raw.MHKV_MODE_MULTI_PROCESS
import io.github.mhayes853.mhkv.raw.MHKV_MODE_SINGLE_PROCESS
import io.github.mhayes853.mhkv.raw.MHKV_RECOVERY_DISCARD
import io.github.mhayes853.mhkv.raw.MHKV_RECOVERY_RECOVER
import io.github.mhayes853.mhkv.raw.raw
import io.github.mhayes853.mhkv.raw.toCString
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.DurationUnit

/**
 * Which store to open, and how to open it.
 *
 * ```kotlin
 * val configuration = MMKVConfiguration(directory, Mode.SingleProcess) {
 *   id = "session"
 *   encryption = Encryption.aes256(key)
 * }
 * val store = MMKVStore.open(configuration)
 * val logs = MMKVStore.open(configuration.copy { id = "logs" })
 * ```
 *
 * Opening the same store twice in one process gives two [MMKVStore]s over the same open files, and
 * the configuration of the first to be opened wins. They must agree on [isReadOnly].
 */
public class MMKVConfiguration private constructor(builder: Builder) {
  /** @param configure Sets the options that differ from their defaults. */
  public constructor(
    directory: MMKVDirectory, mode: Mode, configure: Builder.() -> Unit = {}
  ) : this(Builder(directory, mode).apply(configure))

  /** The directory the store's files are in. It is created if it does not exist. */
  public val directory: MMKVDirectory = builder.directory

  /**
   * Whether anything else may have the store's files open. It has no default, because the wrong
   * choice loses writes.
   */
  public val mode: Mode = builder.mode

  /** The store's identifier, which names its files inside its directory. */
  public val id: String = builder.id

  /** Whether writes and removals are turned away. */
  public val isReadOnly: Boolean = builder.isReadOnly

  /** The cipher and key the store's contents are encrypted with, or `null` for neither. */
  public val encryption: Encryption? = builder.encryption

  /** The size in bytes to create the store's file with. Zero is one page of memory. */
  public val expectedCapacity: Long = builder.expectedCapacity

  /** When the store reclaims the space left by overwritten and removed values. */
  public val compaction: Compaction = builder.compaction

  /** What to do when the store's file fails its integrity check. */
  public val recovery: Recovery = builder.recovery

  /** The data protection the store's files are given on Apple's platforms. */
  public val fileProtection: FileProtection = builder.fileProtection

  /** Whether a write is skipped when the key already holds the same value. */
  public val compareBeforeSet: Boolean = builder.compareBeforeSet

  /** The largest key and value the store accepts, in bytes, or `null` for no limit. */
  public val itemSizeLimit: Long? = builder.itemSizeLimit

  /** How long the store keeps a value that is written without an expiry of its own. */
  public val defaultExpiry: Expiry = builder.defaultExpiry

  /** How a multi-process store watches for changes made elsewhere, while it has a listener. */
  public val externalChanges: ExternalChanges = builder.externalChanges

  /** A configuration that differs from this one in the options that [configure] sets. */
  public fun copy(configure: Builder.() -> Unit): MMKVConfiguration {
    val builder = Builder(this.directory, this.mode)
    builder.id = this.id
    builder.isReadOnly = this.isReadOnly
    builder.encryption = this.encryption
    builder.expectedCapacity = this.expectedCapacity
    builder.compaction = this.compaction
    builder.recovery = this.recovery
    builder.fileProtection = this.fileProtection
    builder.compareBeforeSet = this.compareBeforeSet
    builder.itemSizeLimit = this.itemSizeLimit
    builder.defaultExpiry = this.defaultExpiry
    builder.externalChanges = this.externalChanges
    return MMKVConfiguration(builder.apply(configure))
  }

  override fun toString(): String =
    "MMKVConfiguration(directory=${this.directory}, mode=${this.mode}, id=${this.id})"

  /** Lends [body] this configuration as the library takes one. */
  internal inline fun <R> withHandle(body: (configuration: Long) -> R): R {
    val handle = raw.mhkv_configuration_create(this.directory.path.toCString(), this.mode.code)
    try {
      raw.mhkv_configuration_set_id(handle, this.id.toCString())
      raw.mhkv_configuration_set_read_only(handle, this.isReadOnly)
      this.encryption?.let { raw.mhkv_configuration_set_encryption(handle, it.cipher, it.key) }
      raw.mhkv_configuration_set_expected_capacity(handle, this.expectedCapacity)
      this.compaction.idleSeconds?.let {
        raw.mhkv_configuration_set_opportunistic_compaction(handle, it)
      }
      raw.mhkv_configuration_set_recovery(handle, this.recovery.code)
      raw.mhkv_configuration_set_file_protection(handle, this.fileProtection.code)
      raw.mhkv_configuration_set_compare_before_set(handle, this.compareBeforeSet)
      raw.mhkv_configuration_set_item_size_limit(handle, this.itemSizeLimit ?: 0)
      raw.mhkv_configuration_set_default_expiry(handle, this.defaultExpiry.bits)
      this.externalChanges.applyTo(handle)
      return body(handle)
    } finally {
      raw.mhkv_configuration_destroy(handle)
    }
  }

  /** The options of an [MMKVConfiguration], which it documents. */
  public class Builder internal constructor(
    public var directory: MMKVDirectory,
    public var mode: Mode
  ) {
    public var id: String = MMKVStore.DEFAULT_ID
    public var isReadOnly: Boolean = false
    public var encryption: Encryption? = null
    public var expectedCapacity: Long = 0
    public var compaction: Compaction = Compaction.OnDemand
    public var recovery: Recovery = Recovery.Discard
    public var fileProtection: FileProtection = FileProtection.CompleteUntilFirstUserAuthentication
    public var compareBeforeSet: Boolean = false
    public var itemSizeLimit: Long? = null
    public var defaultExpiry: Expiry = Expiry.Never
    public var externalChanges: ExternalChanges = ExternalChanges.Default
  }

  public companion object {
    /**
     * A single-process store in a new directory inside the system's temporary directory, for a
     * store that does not need to last, such as a test's.
     */
    public fun temporary(configure: Builder.() -> Unit = {}): MMKVConfiguration =
      MMKVConfiguration(MMKVDirectory.temporary(), Mode.SingleProcess, configure)
  }
}

/**
 * Whether anything other than this copy of the library may have a store's files open. Every opener
 * of a file must agree on it.
 */
public enum class Mode(internal val code: Int) {
  /** Nothing else has the store's files open, so reads and writes take no file lock. */
  SingleProcess(MHKV_MODE_SINGLE_PROCESS),

  /**
   * Another process, or another copy of MMKV in this process, may have the store's files open.
   * Every operation takes a file lock, and picks up the other side's changes.
   */
  MultiProcess(MHKV_MODE_MULTI_PROCESS)
}

/** The cipher a store's contents are encrypted with, and its key. */
public class Encryption private constructor(internal val cipher: Int, key: ByteArray) {
  internal val key: ByteArray = key.copyOf()

  override fun equals(other: Any?): Boolean =
    other is Encryption && this.cipher == other.cipher && this.key.contentEquals(other.key)

  override fun hashCode(): Int = 31 * this.cipher + this.key.contentHashCode()

  /** The cipher, without the key. */
  override fun toString(): String =
    if (this.cipher == MHKV_ENCRYPTION_AES128) "Encryption(AES-128)" else "Encryption(AES-256)"

  public companion object {
    /** AES-128 in CFB mode, with a key of 1 to 16 bytes. */
    public fun aes128(key: ByteArray): Encryption = Encryption(MHKV_ENCRYPTION_AES128, key)

    /** AES-128 in CFB mode, with a key whose UTF-8 is 1 to 16 bytes long. */
    public fun aes128(key: String): Encryption = aes128(key.encodeToByteArray())

    /** AES-256 in CFB mode, with a key of 1 to 32 bytes. */
    public fun aes256(key: ByteArray): Encryption = Encryption(MHKV_ENCRYPTION_AES256, key)

    /** AES-256 in CFB mode, with a key whose UTF-8 is 1 to 32 bytes long. */
    public fun aes256(key: String): Encryption = aes256(key.encodeToByteArray())
  }
}

/**
 * When a store reclaims the space left by overwritten and removed values. Every store does so when
 * a write runs out of room.
 */
public class Compaction private constructor(internal val idleSeconds: Double?) {
  override fun equals(other: Any?): Boolean =
    other is Compaction && this.idleSeconds == other.idleSeconds

  override fun hashCode(): Int = this.idleSeconds.hashCode()

  override fun toString(): String =
    if (this.idleSeconds == null) "Compaction(on demand)"
    else "Compaction(after ${this.idleSeconds} s idle)"

  public companion object {
    /** Only when a write runs out of room. */
    public val OnDemand: Compaction = Compaction(null)

    /**
     * Also once the store has been idle for [idle]. This can move stalls out of a burst of writes,
     * at the cost of more disk writes. Read-only and multi-process stores ignore it.
     */
    public fun opportunistic(idle: Duration = 500.milliseconds): Compaction =
      Compaction(idle.toDouble(DurationUnit.SECONDS))
  }
}

/**
 * What to do when a store's file fails its integrity check, which can happen after the process is
 * killed in the middle of a write.
 */
public enum class Recovery(internal val code: Int) {
  /** Discard the file's contents and start empty. */
  Discard(MHKV_RECOVERY_DISCARD),

  /** Keep whatever keys and values can still be read. */
  Recover(MHKV_RECOVERY_RECOVER)
}

/** When iOS lets a store's files be read. Other platforms have nothing like it, and ignore this. */
public enum class FileProtection(internal val code: Int) {
  /** Once the device has been unlocked for the first time since it started. */
  CompleteUntilFirstUserAuthentication(
    MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION
  ),

  /** Always, even before the device is first unlocked. */
  None(MHKV_FILE_PROTECTION_NONE),

  /** The files keep whatever protection they have. */
  Unchanged(MHKV_FILE_PROTECTION_UNCHANGED)
}

/**
 * How a multi-process store watches for changes made by another process, or by another copy of MMKV
 * in this one. It watches only while it has a listener.
 */
public sealed class ExternalChanges {
  /** What carries the store's messages, if that is not the operating system. */
  internal open val transport: ChangeTransport? get() = null

  internal abstract fun applyTo(configuration: Long)

  private class System(val bits: Long, val description: String) : ExternalChanges() {
    override fun applyTo(configuration: Long) =
      raw.mhkv_configuration_set_external_changes(configuration, this.bits)

    override fun equals(other: Any?): Boolean = other is System && this.bits == other.bits

    override fun hashCode(): Int = this.bits.hashCode()

    override fun toString(): String = "ExternalChanges(${this.description})"
  }

  private data class Transport(
    override val transport: ChangeTransport, val pollingEvery: Duration?
  ) : ExternalChanges() {
    override fun applyTo(configuration: Long) {
      val intervalSeconds = when (this.pollingEvery) {
        // Zero is how the library is told not to poll, and is no interval here.
        null -> 0.0
        Duration.ZERO -> Double.NaN
        else -> this.pollingEvery.toDouble(DurationUnit.SECONDS)
      }
      raw.mhkv_configuration_set_change_transport(configuration, intervalSeconds) { message ->
        reportingUncaught { this.transport.send(message) }
      }
    }

    override fun toString(): String =
      if (this.pollingEvery == null) "ExternalChanges(${this.transport})"
      else "ExternalChanges(${this.transport}, every ${this.pollingEvery})"
  }

  public companion object {
    /** Notifications between processes that use this library, and a check every 250 ms for others. */
    public val Default: ExternalChanges = System(MHKV_EXTERNAL_CHANGES_DEFAULT, "default")

    /** Notifications between processes that use this library, with no timer. */
    public val NotificationsOnly: ExternalChanges =
      System(raw.mhkv_external_changes_notifications_only(), "notifications only")

    /** Only on reads, writes, and [MMKVStore.checkForExternalChanges]. */
    public val Manual: ExternalChanges = System(raw.mhkv_external_changes_manual(), "manual")

    /** A check every [interval], and [notifications] between processes that use this library. */
    public fun polling(interval: Duration, notifications: Boolean = true): ExternalChanges = System(
      raw.mhkv_external_changes_polling(interval.toDouble(DurationUnit.SECONDS), notifications),
      "every $interval"
    )

    /**
     * Messages that [transport] carries, in place of the operating system's notifications. Every
     * process that shares the store needs one that reaches the others.
     *
     * @param pollingEvery How often to check as well, for writers that have no transport, or `null`
     *   not to.
     */
    public fun transport(
      transport: ChangeTransport, pollingEvery: Duration? = null
    ): ExternalChanges = Transport(transport, pollingEvery)
  }
}
