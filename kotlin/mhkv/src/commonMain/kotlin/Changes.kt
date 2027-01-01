package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.MHKV_CHANGE_EXTERNAL_KEYS
import io.github.mhayes853.mhkv.raw.MHKV_CHANGE_LOCAL_KEYS
import io.github.mhayes853.mhkv.raw.MHKV_WHOLE_STORE_REASON_CLOSED
import io.github.mhayes853.mhkv.raw.MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE
import io.github.mhayes853.mhkv.raw.MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP
import io.github.mhayes853.mhkv.raw.MHKV_WHOLE_STORE_REASON_RESUMED
import io.github.mhayes853.mhkv.raw.raw
import kotlin.concurrent.atomics.AtomicLong
import kotlin.concurrent.atomics.ExperimentalAtomicApi

/**
 * One change to a store. A batch is only ever one kind of change:
 *
 * ```kotlin
 * store.subscribe { batch ->
 *   when (batch) {
 *     is ChangeBatch.LocalKeys -> println("changed here: ${batch.keys}")
 *     is ChangeBatch.ExternalKeys -> println("changed elsewhere: ${batch.keys}")
 *     is ChangeBatch.WholeStore -> println("anything may have changed: ${batch.reason}")
 *   }
 * }
 * ```
 */
public sealed class ChangeBatch(
  /** The store that changed, to read the new values from. */
  public val store: MMKVStore
) {
  /**
   * The keys that may read differently, in the order they first changed. It is empty for a change to
   * the whole store, which can be a change to any key: see [hasChangeCandidate].
   */
  public abstract val keys: Set<String>

  /**
   * Whether the change came from another process, or from another copy of MMKV in this one, rather
   * than through this library.
   */
  public abstract val isExternal: Boolean

  /** Whether the value of [key] may have changed. */
  public open fun hasChangeCandidate(key: String): Boolean = key in this.keys

  /** Whether the value of [key] may have changed. */
  public fun hasChangeCandidate(key: Key<*>): Boolean = this.hasChangeCandidate(key.name)

  /**
   * Whether the value of [prefix], or of a key under it, may have changed. [MMKVStore.keysUnder]
   * says which keys those are.
   */
  public open fun hasChangeCandidatesUnder(prefix: String, separator: String = "."): Boolean =
    this.keys.any { it.isAtOrUnder(prefix, separator) }

  /** One operation set or removed [keys] through this library, in this process. */
  public class LocalKeys internal constructor(
    store: MMKVStore, override val keys: Set<String>
  ) : ChangeBatch(store) {
    override val isExternal: Boolean get() = false

    override fun toString(): String = "LocalKeys(${this.keys})"
  }

  /** Another process, or another copy of MMKV in this one, set or removed [keys]. */
  public class ExternalKeys internal constructor(
    store: MMKVStore, override val keys: Set<String>
  ) : ChangeBatch(store) {
    override val isExternal: Boolean get() = true

    override fun toString(): String = "ExternalKeys(${this.keys})"
  }

  /** Any key may read differently, and the store cannot say which. */
  public class WholeStore internal constructor(
    store: MMKVStore, public val reason: Reason, override val isExternal: Boolean
  ) : ChangeBatch(store) {
    override val keys: Set<String> get() = emptySet()

    override fun hasChangeCandidate(key: String): Boolean = true

    override fun hasChangeCandidatesUnder(prefix: String, separator: String): Boolean = true

    override fun toString(): String = "WholeStore(${this.reason})"

    /** Why any key may read differently. */
    public enum class Reason(internal val code: Int) {
      /** Another process, or another copy of MMKV in this one, changed keys the store couldn't identify. */
      ExternalChange(MHKV_WHOLE_STORE_REASON_EXTERNAL_CHANGE),

      /** The store was resumed. It turned reads away until then, and may have been changed elsewhere. */
      Resumed(MHKV_WHOLE_STORE_REASON_RESUMED),

      /** The store was overwritten with its copy in a backup. */
      RestoredFromBackup(MHKV_WHOLE_STORE_REASON_RESTORED_FROM_BACKUP),

      /** The store was closed, so every key now reads as missing. A listener is told nothing more. */
      Closed(MHKV_WHOLE_STORE_REASON_CLOSED)
    }
  }
}

internal fun changeBatch(
  store: MMKVStore, kind: Int, wholeStoreReason: Int, isExternal: Boolean, keys: Set<String>
): ChangeBatch = when (kind) {
  MHKV_CHANGE_LOCAL_KEYS -> ChangeBatch.LocalKeys(store, keys)
  MHKV_CHANGE_EXTERNAL_KEYS -> ChangeBatch.ExternalKeys(store, keys)
  else -> ChangeBatch.WholeStore(store, reasonOf(wholeStoreReason), isExternal)
}

/** The header asks for a reason that is added later to be treated as an external change. */
private fun reasonOf(code: Int): ChangeBatch.WholeStore.Reason =
  ChangeBatch.WholeStore.Reason.entries.find { it.code == code }
    ?: ChangeBatch.WholeStore.Reason.ExternalChange

private fun String.isAtOrUnder(prefix: String, separator: String): Boolean {
  if (this == prefix) return true
  if (prefix.isEmpty()) return this.isNotEmpty()
  val start = prefix + separator
  return this.length > start.length && this.startsWith(start)
}

/**
 * A listener registration. Call [close] to stop listening, or scope the listener to a block with [use].
 *
 * Store listeners close automatically with their store. Close process-wide integrity listeners
 * explicitly. Closing twice is harmless. A callback already running may finish after close returns.
 * Dropping the reference does not close the subscription.
 */
public class Subscription internal constructor(
  register: (AutoCloseable) -> Long
) : AutoCloseable by nativeSubscription(raw::mhkv_subscription_cancel, register)

// A store can close on another thread before register returns its handle.
@OptIn(ExperimentalAtomicApi::class)
internal fun nativeSubscription(
  cancel: (Long) -> Unit, register: (AutoCloseable) -> Long
): AutoCloseable {
  val handle = AtomicLong(0L)
  val subscription = AutoCloseable {
    val address = handle.exchange(CLOSED)
    if (address != 0L && address != CLOSED) cancel(address)
  }
  val address = register(subscription)
  if (!handle.compareAndSet(0L, address)) cancel(address)
  return subscription
}

private const val CLOSED = -1L
