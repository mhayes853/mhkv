package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.LogCallback
import io.github.mhayes853.mhkv.raw.MHKV_INTEGRITY_FAILURE_CHECKSUM
import io.github.mhayes853.mhkv.raw.MHKV_INTEGRITY_FAILURE_FILE_LENGTH
import io.github.mhayes853.mhkv.raw.MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY
import io.github.mhayes853.mhkv.raw.MHKV_LOG_ERROR
import io.github.mhayes853.mhkv.raw.MHKV_LOG_INFO
import io.github.mhayes853.mhkv.raw.MHKV_LOG_NONE
import io.github.mhayes853.mhkv.raw.MHKV_LOG_WARNING
import io.github.mhayes853.mhkv.raw.raw
import kotlin.concurrent.Volatile

/**
 * What the library logs, which every store in the process shares.
 *
 * Warnings and errors are printed to standard error, or to the system log on Android, until this
 * says otherwise:
 *
 * ```kotlin
 * MMKVLog.minimumLevel = MMKVLog.Level.Info
 * MMKVLog.handler = { message -> logger.log(message.text) }
 * ```
 */
public object MMKVLog {
  /** How severe a message is. */
  public enum class Level(internal val code: Int) {
    /** What the library is doing, such as loading a file. */
    Info(MHKV_LOG_INFO),

    /** Something unexpected that the library carried on from. */
    Warning(MHKV_LOG_WARNING),

    /** A failure, such as a file that cannot be opened. */
    Error(MHKV_LOG_ERROR)
  }

  /** One message, with the place in the library that logged it. */
  public class Message internal constructor(
    public val level: Level,
    public val text: String,
    public val file: String,
    public val function: String,
    public val line: Int
  ) {
    override fun toString(): String = "[${this.level}] ${this.text}"
  }

  /** The least severe level that is logged, or `null` to log nothing. */
  public var minimumLevel: Level?
    get() = levelOf(raw.mhkv_log_minimum_level())
    set(value) = raw.mhkv_log_set_minimum_level(value?.code ?: MHKV_LOG_NONE)

  /**
   * Is given every message, in place of where messages go by default. `null` sends them there again.
   *
   * It runs on the thread that logged the message, usually while the library holds the lock of the
   * store the message is about. It must not read or write a store.
   */
  @Volatile
  public var handler: ((Message) -> Unit)? = null
    set(value) {
      field = value
      raw.mhkv_log_set_handler(value?.let(::callback))
    }

  private fun callback(handler: (Message) -> Unit) = LogCallback { level, text, file, function, line ->
    reportingUncaught {
      handler(
        Message(
          levelOf(level) ?: Level.Error, text.decodeToString(), file.decodeToString(),
          function.decodeToString(), line
        )
      )
    }
  }

  private fun levelOf(code: Int): Level? = Level.entries.find { it.code == code }
}

/**
 * A store's file that failed its integrity check as it was loaded.
 *
 * @property storeId The store's identifier. Stores with the same one in different directories cannot
 *   be told apart.
 * @property kind The check that failed.
 */
public class IntegrityFailure internal constructor(
  public val storeId: String, public val kind: Kind
) {
  override fun toString(): String = "IntegrityFailure(${this.storeId}, ${this.kind})"

  /** The check a store's file failed. */
  public enum class Kind(internal val code: Int) {
    /** The file's contents do not match their checksum. */
    Checksum(MHKV_INTEGRITY_FAILURE_CHECKSUM),

    /** The file is not as long as it records itself to be. */
    FileLength(MHKV_INTEGRITY_FAILURE_FILE_LENGTH),

    /** The file is intact, but cannot be read with the key the store was opened with. */
    WrongEncryptionKey(MHKV_INTEGRITY_FAILURE_WRONG_ENCRYPTION_KEY)
  }
}
