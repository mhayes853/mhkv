package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.raw
import io.github.mhayes853.mhkv.raw.readBytes
import io.github.mhayes853.mhkv.raw.toCString
import io.github.mhayes853.mhkv.raw.toPackedList
import io.github.mhayes853.mhkv.raw.unpackStrings

/**
 * Reads the value of one key, for a [Converter].
 *
 * Every function returns `null` if the key has no value. A store does not record a value's type, so
 * read it as the type it was written as.
 */
public class ValueReader internal constructor(private val store: MMKVStore, key: String) {
  private val key = key.toCString()

  public fun boolean(): Boolean? {
    val out = BooleanArray(1)
    return if (this.read { raw.mhkv_store_get_bool(it, this.key, out) }) out[0] else null
  }

  public fun int(): Int? {
    val out = IntArray(1)
    return if (this.read { raw.mhkv_store_get_int32(it, this.key, out) }) out[0] else null
  }

  public fun uint(): UInt? {
    val out = IntArray(1)
    return if (this.read { raw.mhkv_store_get_uint32(it, this.key, out) }) out[0].toUInt() else null
  }

  public fun long(): Long? {
    val out = LongArray(1)
    return if (this.read { raw.mhkv_store_get_int64(it, this.key, out) }) out[0] else null
  }

  public fun ulong(): ULong? {
    val out = LongArray(1)
    return if (this.read { raw.mhkv_store_get_uint64(it, this.key, out) }) out[0].toULong() else null
  }

  public fun float(): Float? {
    val out = FloatArray(1)
    return if (this.read { raw.mhkv_store_get_float(it, this.key, out) }) out[0] else null
  }

  public fun double(): Double? {
    val out = DoubleArray(1)
    return if (this.read { raw.mhkv_store_get_double(it, this.key, out) }) out[0] else null
  }

  // A store keeps a string and its UTF-8 in the same form. Reading and writing the bytes keeps a
  // U+0000 inside a string, which would end it as the header takes strings.
  public fun string(): String? = this.bytes()?.decodeToString()

  public fun bytes(): ByteArray? = this.store.withHandle { handle ->
    readBytes { buffer, outCount ->
      raw.mhkv_store_get_bytes(handle, this.key, buffer, outCount)
    }
  }

  public fun strings(): List<String>? = this.store.withHandle { handle ->
    val outCount = LongArray(1)
    readBytes { buffer, outSize ->
      raw.mhkv_store_get_strings(handle, this.key, buffer, outSize, outCount)
    }
  }?.unpackStrings()

  private inline fun read(read: (store: Long) -> Boolean): Boolean = this.store.withHandle(read)
}

/**
 * Writes the value of one key, for a [Converter].
 *
 * Every function returns whether the store took the value. The write has the expiry that was given
 * to the store, so a converter does not handle one.
 */
public class ValueWriter internal constructor(
  private val store: MMKVStore, key: String, expiry: Expiry?
) {
  private val key = key.toCString()
  private val expiry = expiry.bitsOrDefault()

  public fun set(value: Boolean): Boolean =
    this.store.withHandle { raw.mhkv_store_set_bool(it, this.key, value, this.expiry) }

  public fun set(value: Int): Boolean =
    this.store.withHandle { raw.mhkv_store_set_int32(it, this.key, value, this.expiry) }

  public fun set(value: UInt): Boolean =
    this.store.withHandle { raw.mhkv_store_set_uint32(it, this.key, value.toInt(), this.expiry) }

  public fun set(value: Long): Boolean =
    this.store.withHandle { raw.mhkv_store_set_int64(it, this.key, value, this.expiry) }

  public fun set(value: ULong): Boolean =
    this.store.withHandle { raw.mhkv_store_set_uint64(it, this.key, value.toLong(), this.expiry) }

  public fun set(value: Float): Boolean =
    this.store.withHandle { raw.mhkv_store_set_float(it, this.key, value, this.expiry) }

  public fun set(value: Double): Boolean =
    this.store.withHandle { raw.mhkv_store_set_double(it, this.key, value, this.expiry) }

  public fun set(value: String): Boolean = this.set(value.encodeToByteArray())

  public fun set(value: ByteArray): Boolean =
    this.store.withHandle { raw.mhkv_store_set_bytes(it, this.key, value, this.expiry) }

  /** @throws IllegalArgumentException If a string contains U+0000. */
  public fun set(value: List<String>): Boolean {
    val packed = value.toPackedList()
    return this.store.withHandle { raw.mhkv_store_set_strings(it, this.key, packed, this.expiry) }
  }
}
