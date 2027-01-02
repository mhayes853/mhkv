package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.ChangeCallback
import io.github.mhayes853.mhkv.raw.MHKV_ENCRYPTION_NONE
import io.github.mhayes853.mhkv.raw.MHKV_WHOLE_STORE_REASON_CLOSED
import io.github.mhayes853.mhkv.raw.raw
import io.github.mhayes853.mhkv.raw.readBytes
import io.github.mhayes853.mhkv.raw.toCString
import io.github.mhayes853.mhkv.raw.toPackedList
import io.github.mhayes853.mhkv.raw.unpackStrings
import kotlin.concurrent.Volatile
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

/**
 * A key-value store in a file that is mapped into memory.
 *
 * ```kotlin
 * val store = MMKVStore.open(MMKVDirectory("/var/lib/app/mmkv"), Mode.SingleProcess)
 *
 * store.set("username", "blob")
 * store.getString("username")  // "blob"
 * store.getDouble("volume") ?: 1.0
 * ```
 *
 * A store can be used from any thread. It does not record the type of a value, so read a key as the
 * type it was written as, which a [Key] sees to.
 *
 * Writes return whether the store took the value, and do not throw. A write is turned away when its
 * key is empty, when the store is read-only, suspended or closed, and when the key and value are
 * larger than the store's `itemSizeLimit`. A key cannot contain U+0000, and every function that is
 * given one that does throws an [IllegalArgumentException].
 */
public class MMKVStore private constructor(
  /** The configuration this was opened with. */
  public val configuration: MMKVConfiguration,
  private val handle: Long
) : AutoCloseable {
  // Volatile for `keepReachable`, which reads it on Kotlin/Native.
  @Volatile
  internal var cleaner: Any = destroyWhenUnreachable(this, this.handle)
    private set

  /** What hears of changes, if the store was given a transport. A single-process store has none. */
  private val receiver: ChangeReceiver? =
    this.configuration.externalChanges.transport
      ?.takeIf { this.configuration.mode == Mode.MultiProcess }
      ?.let { ChangeReceiver(it, this::receiveChangeMessage) }

  /** Lends [body] the handle, which is not destroyed until [body] returns. */
  internal inline fun <R> withHandle(body: (store: Long) -> R): R {
    try {
      return body(this.handle)
    } finally {
      keepReachable(this)
    }
  }

  override fun toString(): String =
    "MMKVStore(${this.configuration.id} in ${this.configuration.directory})"

  // Typed keys

  /** The value of [key], or its default if it has none. */
  public operator fun <T> get(key: Key<T>): T =
    key.converter.read(ValueReader(this, key.name)) ?: key.default

  /**
   * Stores [value] under [key], or removes the key if [value] is `null`.
   *
   * @return Whether the store took the value or removal. Removing a key that has no value succeeds.
   */
  public operator fun <T> set(key: Key<T>, value: T): Boolean = this.write(key, value, null)

  /** Stores [value] under [key] for as long as [expiry] says. See [set]. */
  public fun <T> set(key: Key<T>, value: T, expiry: Expiry): Boolean =
    this.write(key, value, expiry)

  private fun <T> write(key: Key<T>, value: T, expiry: Expiry?): Boolean {
    if (value == null) {
      if (key.name in this) return this.remove(key.name)
      return !this.isClosed && !this.isSuspended
    }
    return key.converter.write(ValueWriter(this, key.name, expiry), value)
  }

  /**
   * Stores what [transform] makes of the value of [key], with nothing else able to write to the
   * store in between:
   *
   * ```kotlin
   * store.update(Keys.launches) { it + 1 }
   * ```
   *
   * The write gives the key [expiry], or the store's default, whatever expiry it had. Nothing is
   * written if [transform] throws. [transform] runs as the block of [withExclusiveLock] does.
   *
   * @return Whether the store took the result. A store that is suspended or closed does not run
   *   [transform].
   */
  public fun <T> update(key: Key<T>, expiry: Expiry? = null, transform: (T) -> T): Boolean =
    this.withExclusiveLockOrNull { this.write(key, transform(this[key]), expiry) } ?: false

  /**
   * A property that reads and writes [key]:
   *
   * ```kotlin
   * class Preferences(store: MMKVStore) {
   *   var username by store.property(Keys.username)
   *   var volume by store.property(Keys.volume)
   * }
   * ```
   */
  public fun <T> property(key: Key<T>): ReadWriteProperty<Any?, T> =
    object : ReadWriteProperty<Any?, T> {
      override fun getValue(thisRef: Any?, property: KProperty<*>): T = this@MMKVStore[key]

      override fun setValue(thisRef: Any?, property: KProperty<*>, value: T) {
        this@MMKVStore[key] = value
      }
    }

  // Reads
  //
  // Each returns `null` if the key has no value, which no stored value is.

  public fun getBoolean(key: String): Boolean? = ValueReader(this, key).boolean()

  public fun getInt(key: String): Int? = ValueReader(this, key).int()

  public fun getUInt(key: String): UInt? = ValueReader(this, key).uint()

  public fun getLong(key: String): Long? = ValueReader(this, key).long()

  public fun getULong(key: String): ULong? = ValueReader(this, key).ulong()

  public fun getFloat(key: String): Float? = ValueReader(this, key).float()

  public fun getDouble(key: String): Double? = ValueReader(this, key).double()

  public fun getString(key: String): String? = ValueReader(this, key).string()

  public fun getBytes(key: String): ByteArray? = ValueReader(this, key).bytes()

  public fun getStrings(key: String): List<String>? = ValueReader(this, key).strings()

  /** The value of [key] that [converter] reads. */
  public fun <T : Any> get(key: String, converter: Converter<T>): T? =
    converter.read(ValueReader(this, key))

  // Writes
  //
  // Each returns whether the store took the value. A `null` expiry is the store's `defaultExpiry`.

  public fun set(key: String, value: Boolean, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: Int, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: UInt, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: Long, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: ULong, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: Float, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: Double, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: String, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  public fun set(key: String, value: ByteArray, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  /** @throws IllegalArgumentException If a string of [value] contains U+0000. */
  public fun set(key: String, value: List<String>, expiry: Expiry? = null): Boolean =
    ValueWriter(this, key, expiry).set(value)

  /** Stores [value] under [key] as [converter] writes it. */
  public fun <T : Any> set(
    key: String, value: T, converter: Converter<T>, expiry: Expiry? = null
  ): Boolean = converter.write(ValueWriter(this, key, expiry), value)

  // Keys

  /** The number of keys in the store. */
  public val count: Int get() = this.withHandle(raw::mhkv_store_count).toInt()

  /** A copy of every key in the store, in no particular order. */
  public fun keys(): Set<String> = this.readKeys(raw::mhkv_store_keys)

  /**
   * [prefix], if it has a value, and every key under it, which are those that start with [prefix]
   * and then [separator]. So `settings.theme` is under `settings`, and `settingsTheme` is not. Every
   * key is under an empty prefix.
   */
  public fun keysUnder(prefix: String, separator: String = "."): Set<String> =
    this.readKeys { store, buffer, outSize, outCount ->
      raw.mhkv_store_keys_under(
        store, prefix.toCString(), separator.toCString(), buffer, outSize, outCount
      )
    }

  private inline fun readKeys(read: (Long, ByteArray?, LongArray, LongArray) -> Unit): Set<String> {
    val outCount = LongArray(1)
    val packed = this.withHandle { handle ->
      readBytes { buffer, outSize ->
        read(handle, buffer, outSize, outCount)
        true
      }
    }
    return packed!!.unpackStrings().toSet()
  }

  /** Whether [key] has a value. */
  public operator fun contains(key: String): Boolean =
    this.withHandle { raw.mhkv_store_contains(it, key.toCString()) }

  /** Whether [key] has a value, which its default is not. */
  public operator fun contains(key: Key<*>): Boolean = key.name in this

  /** The length in bytes of the string or bytes under [key], without reading them. */
  public fun valueSize(key: String): Long? {
    val outSize = LongArray(1)
    val hasValue = this.withHandle { raw.mhkv_store_value_size(it, key.toCString(), outSize) }
    return if (hasValue) outSize[0] else null
  }

  /**
   * Removes [key] and its value.
   *
   * @return Whether there was a value to remove, which is `false` when the store turned the removal
   *   away.
   */
  public fun remove(key: String): Boolean =
    this.withHandle { raw.mhkv_store_remove(it, key.toCString()) }

  /** Removes [key] and its value, after which it reads as its default. See [remove]. */
  public fun remove(key: Key<*>): Boolean = this.remove(key.name)

  /** Removes [keys] and their values, as one operation. */
  public fun removeAll(keys: Iterable<String>): Unit =
    this.withHandle { raw.mhkv_store_remove_many(it, keys.toPackedList()) }

  /** Removes the keys that [keysUnder] returns, as one operation. */
  public fun removeUnder(prefix: String, separator: String = "."): Unit =
    this.withHandle { raw.mhkv_store_remove_under(it, prefix.toCString(), separator.toCString()) }

  /**
   * Removes every key and value.
   *
   * @param keepCapacity Whether the store's file keeps its size, which is faster and saves growing
   *   it again.
   */
  public fun clear(keepCapacity: Boolean = false): Unit =
    this.withHandle { raw.mhkv_store_remove_all(it, keepCapacity) }

  /**
   * Copies every key and value of [source] into this store, replacing the keys it already has.
   *
   * @return The number of keys copied.
   */
  public fun importAll(source: MMKVStore): Int = this.withHandle { store ->
    source.withHandle { raw.mhkv_store_import_all(store, it) }
  }.toInt()

  // Exclusive access

  /**
   * Runs [block] with nothing else able to read or write the store: no other thread and, for a
   * multi-process store, no other process.
   *
   * ```kotlin
   * val size = store.withExclusiveLock { Size(it[Keys.width], it[Keys.height]) }
   * ```
   *
   * Use it for several reads and writes that belong together. The block is given the store, and may
   * take the lock again. Listeners are told about the keys it changed once it returns, each key once.
   * The writes are not atomic if the process is killed during the block.
   *
   * The block always runs. If the store is suspended or closed, or its file cannot be locked, the
   * block runs without the lock, its reads find nothing, and its writes return `false`.
   * [withExclusiveLockOrNull] tells this apart.
   *
   * The lock belongs to a thread, so the block cannot suspend, and must not wait for another thread
   * that uses the store. A virtual thread stays on its carrier for the length of the block.
   */
  public fun <R> withExclusiveLock(block: (MMKVStore) -> R): R {
    // Neither this nor the functions it calls are inline, which would let the block suspend.
    //
    // The library calls the block, rather than being told to lock and unlock around it. It turns away
    // everything the block does if it cannot lock the file, and its frame on the stack is what keeps
    // a virtual thread where it is.
    var result: Result<R>? = null
    this.withHandle {
      raw.mhkv_store_with_exclusive_lock(it) { result = runCatching { block(this) } }
    }
    return checkNotNull(result) { "The library did not run the block." }.getOrThrow()
  }

  /**
   * Runs [block] as [withExclusiveLock] does, or returns `null` without running it if the lock cannot
   * be taken.
   */
  public fun <R> withExclusiveLockOrNull(block: (MMKVStore) -> R): R? =
    // The lock is recursive. Taking it a second time, inside, is what says whether it was taken.
    this.withExclusiveLock {
      if (this.withHandle(raw::mhkv_store_lock_exclusive)) this.unlockAfter(block) else null
    }

  private fun <R> unlockAfter(block: (MMKVStore) -> R): R {
    val result = runCatching { block(this) }
    check(this.withHandle(raw::mhkv_store_unlock_exclusive)) {
      "The block ended on another thread than it began on, which still holds the store's lock."
    }
    return result.getOrThrow()
  }

  // Changes

  /**
   * Calls [onChange] once per change until you close the subscription or the store.
   *
   * It runs on the thread that made or noticed the change, after the operation is done, and may read
   * and write the store. An exception it throws does not reach that operation. It goes where one that
   * nothing catches does on the platform: the thread's handler on the JVM, and
   * `processUnhandledException` on Kotlin/Native, which ends the program unless a hook is set.
   */
  public fun subscribe(onChange: (ChangeBatch) -> Unit): Subscription =
    this.listen(onChange, register = raw::mhkv_store_subscribe)

  /** Calls [onChange] for each change that may have changed [key], as [subscribe] does. */
  public fun subscribe(key: String, onChange: (ChangeBatch) -> Unit): Subscription =
    this.listen(onChange) { store, callback ->
      raw.mhkv_store_subscribe_key(store, key.toCString(), callback)
    }

  /**
   * Calls [onChange] for each change that may have changed [key] or any of [others], as [subscribe]
   * does. An operation that changes several of them is one change.
   */
  public fun subscribe(
    key: Key<*>, vararg others: Key<*>, onChange: (ChangeBatch) -> Unit
  ): Subscription {
    if (others.isEmpty()) return this.subscribe(key.name, onChange)
    val names = others.mapTo(mutableSetOf(key.name)) { it.name }
    return this.listen(onChange, only = names, register = raw::mhkv_store_subscribe)
  }

  /**
   * Calls [onChange] for each change that may have changed [prefix] or a key under it, as [subscribe]
   * does. [keysUnder] says which keys those are.
   */
  public fun subscribeUnder(
    prefix: String, separator: String = ".", onChange: (ChangeBatch) -> Unit
  ): Subscription = this.listen(onChange) { store, callback ->
    raw.mhkv_store_subscribe_under(store, prefix.toCString(), separator.toCString(), callback)
  }

  /**
   * Calls [onValue] with the value of [key] before this returns, and again whenever it may have
   * changed.
   *
   * The value can be the one it was last given. It is the key's default once the store is closed, and
   * while it is suspended. What the key's converter throws is thrown from here for the first value,
   * and treated as an exception from [onValue] after that. See [subscribe].
   */
  public fun <T> observe(key: Key<T>, onValue: (T) -> Unit): Subscription {
    val subscription = this.subscribe(key) { onValue(this[key]) }
    try {
      onValue(this[key])
    } catch (error: Throwable) {
      subscription.close()
      throw error
    }
    return subscription
  }

  /** Tells [onChange] about each change, or about each that may have changed a key in [only]. */
  private fun listen(
    onChange: (ChangeBatch) -> Unit,
    only: Set<String>? = null,
    register: (Long, ChangeCallback) -> Long
  ): Subscription {
    val subscription = registerSubscription(this.receiver) { owner ->
      val callback = ChangeCallback { _, kind, reason, isExternal, packedKeys ->
        reportingUncaught {
          if (reason == MHKV_WHOLE_STORE_REASON_CLOSED) owner.close()
          val changed = packedKeys.unpackStrings().toSet()
          val observed = if (only == null) changed else changed intersect only
          // Only a change to the whole store has no keys.
          if (changed.isEmpty() || observed.isNotEmpty()) {
            onChange(changeBatch(this, kind, reason, isExternal, observed))
          }
        }
      }
      this.withHandle { register(it, callback) }
    }
    // A listener registered after the final batch will never receive it.
    if (this.isClosed) subscription.close()
    return subscription
  }

  /**
   * Checks whether another process, or another copy of MMKV, changed the store, and tells listeners if
   * so. Reads and writes check as well, so this is only needed while the store is otherwise idle.
   */
  public fun checkForExternalChanges(): Unit =
    this.withHandle(raw::mhkv_store_check_for_external_changes)

  private fun receiveChangeMessage(message: ByteArray): Unit =
    this.withHandle { raw.mhkv_store_receive_change_message(it, message) }

  // Lifetime

  /** Whether the store has been closed, through this or through another [MMKVStore] over its files. */
  public val isClosed: Boolean get() = this.withHandle(raw::mhkv_store_is_closed)

  /**
   * Closes the store's files, once the operations that other threads have under way are done. It
   * closes every [MMKVStore] over the same files in this process, since they share them.
   *
   * A closed store can still be called. Its reads find nothing, its writes return `false`, and what
   * throws an [MMKVException] throws one with [MMKVException.Status.StoreIsClosed]. To use the store
   * again, open it again.
   *
   * A store that is never closed stays open for as long as the process runs, even once nothing refers
   * to it.
   *
   * Inside [withExclusiveLock] this takes effect once the thread gives up the lock.
   */
  override fun close(): Unit = this.withHandle(raw::mhkv_store_close)

  /** Whether the store is suspended. */
  public val isSuspended: Boolean get() = this.withHandle(raw::mhkv_store_is_suspended)

  /**
   * Stops a multi-process store from taking its file lock, and returns once nothing holds it.
   *
   * iOS ends an app that is suspended while it holds a lock on a file it shares with other processes.
   * Suspend the store when the app is about to stop running, and [resume] it afterwards. Until then
   * its reads find nothing and its writes return `false`. A single-process store takes no file lock,
   * so this does nothing to one.
   *
   * This does not suspend a coroutine. Do not call it inside [withExclusiveLock], which holds the lock.
   */
  public fun suspend(): Unit = this.withHandle(raw::mhkv_store_suspend)

  /** Lets the store take its file lock again, and tells listeners that anything may have changed. */
  public fun resume(): Unit = this.withHandle(raw::mhkv_store_resume)

  // Maintenance

  /** The size of the store's file in bytes. */
  public val byteSize: Long get() = this.withHandle(raw::mhkv_store_byte_size)

  /** The number of bytes of the store's file that hold data. */
  public val usedByteSize: Long get() = this.withHandle(raw::mhkv_store_used_byte_size)

  /** Rewrites the store's file without the space left by removed and overwritten values. */
  public fun trim(): Unit = this.withHandle(raw::mhkv_store_trim)

  /**
   * Lets go of the memory the store holds, for when memory is short. Nothing is lost, and the next
   * read or write loads the file again.
   */
  public fun releaseMemory(): Unit = this.withHandle(raw::mhkv_store_release_memory)

  /**
   * Waits until the store's contents reach the disk. The operating system sees to that by itself, even
   * if the process crashes, so this only matters when the device may lose power.
   */
  public fun sync(): Unit = this.withHandle(raw::mhkv_store_sync).throwUnlessOk()

  /** Whether the store's file records when keys expire, which it does from the first write that does. */
  public val isExpiryEnabled: Boolean get() = this.withHandle(raw::mhkv_store_is_expiry_enabled)

  /**
   * Rewrites the store's file in the format it had before its first write that expires, which is the
   * one react-native-mmkv reads. Every key that has not expired is then kept until it is removed.
   */
  public fun disableExpiry(): Unit = this.withHandle(raw::mhkv_store_disable_expiry).throwUnlessOk()

  /** Encrypts the store again with [encryption], or decrypts it if that is `null`. */
  public fun rekey(encryption: Encryption?): Unit = this.withHandle {
    raw.mhkv_store_rekey(it, encryption?.cipher ?: MHKV_ENCRYPTION_NONE, encryption?.key)
  }.throwUnlessOk()

  /** Copies the store's files into the directory [to], replacing a copy already there. */
  public fun backUp(to: MMKVDirectory): Unit =
    this.withHandle { raw.mhkv_store_back_up(it, to.path.toCString()) }.throwUnlessOk()

  /**
   * Replaces the store's contents with those of its copy in the directory [from].
   *
   * @return Whether there was a copy to restore.
   */
  public fun restore(from: MMKVDirectory): Boolean = this.withHandle { store ->
    booleanOut { raw.mhkv_store_restore(store, from.path.toCString(), it) }
  }

  public companion object {
    /** The identifier of a store that is given none, which is react-native-mmkv's default as well. */
    public const val DEFAULT_ID: String = "mmkv.default"

    /**
     * Opens a store.
     *
     * ```kotlin
     * val store = MMKVStore.open(MMKVDirectory("/var/lib/app/mmkv"), Mode.SingleProcess) {
     *   id = "session"
     *   defaultExpiry = Expiry.after(1.hours)
     * }
     * ```
     *
     * @param configure Sets the options that differ from their defaults, which [MMKVConfiguration]
     *   describes.
     */
    public fun open(
      directory: MMKVDirectory, mode: Mode, configure: MMKVConfiguration.Builder.() -> Unit = {}
    ): MMKVStore = open(MMKVConfiguration(directory, mode, configure))

    /** Opens the store that [configuration] describes. */
    public fun open(configuration: MMKVConfiguration): MMKVStore {
      val outStore = LongArray(1)
      configuration.withHandle { raw.mhkv_store_open(it, outStore) }.throwUnlessOk()
      return MMKVStore(configuration, outStore[0])
    }

    /** Opens an empty store that does not need to last. See [MMKVConfiguration.temporary]. */
    public fun openTemporary(configure: MMKVConfiguration.Builder.() -> Unit = {}): MMKVStore =
      open(MMKVConfiguration.temporary(configure))

    /**
     * Calls [onFailure] whenever the file of any store in this process fails its integrity check, from
     * now on. The store's `recovery` option says what becomes of its contents.
     *
     * It runs on the thread that was loading the file, while the library holds the store's lock. It
     * must not read or write a store.
     */
    public fun subscribeToIntegrityFailures(onFailure: (IntegrityFailure) -> Unit): Subscription =
      registerSubscription {
        raw.mhkv_subscribe_to_integrity_failures { id, kind ->
          reportingUncaught { onFailure(IntegrityFailure(id.decodeToString(), failureKindOf(kind))) }
        }
      }

    private fun failureKindOf(code: Int): IntegrityFailure.Kind =
      IntegrityFailure.Kind.entries.find { it.code == code } ?: IntegrityFailure.Kind.Checksum
  }
}

/** Has [receiver] receive from before the subscription is registered until it is cancelled. */
private fun registerSubscription(
  receiver: ChangeReceiver? = null, register: (AutoCloseable) -> Long
): Subscription {
  receiver?.addListener()
  try {
    return Subscription(nativeSubscription(cancel = {
      raw.mhkv_subscription_cancel(it)
      receiver?.removeListener()
    }, register))
  } catch (error: Throwable) {
    receiver?.removeListener()
    throw error
  }
}
