package io.github.mhayes853.mhkv

/**
 * A key of a store, together with how its value is stored and what a missing one reads as.
 *
 * Declare an app's keys in one place, so that every use of a key agrees about it:
 *
 * ```kotlin
 * object Keys {
 *   val username = Key.string("username")               // Key<String?>
 *   val volume = Key.double("volume", default = 0.5)    // Key<Double>
 *   val theme = Key.enum("theme", default = Theme.Light)
 *   fun draft(id: Int) = Key.string("draft.$id")
 * }
 *
 * store[Keys.username] = "blob"
 * store[Keys.volume]  // 0.5 until a volume is stored
 * ```
 *
 * [T] is what reading the key returns. A key without a default reads `null` when it has no value, so
 * its [T] is nullable, and writing `null` removes it. A key with a default does neither.
 *
 * A key reads and writes what a string of the same name does, so the two can be mixed. Two keys are
 * equal when their names, converters and defaults are.
 *
 * @property name The key in the store.
 * @property converter How the value is stored.
 * @property default What the key reads as when it has no value. Reading it stores nothing.
 */
public class Key<T>(
  public val name: String,
  public val converter: Converter<T & Any>,
  public val default: T
) {
  override fun equals(other: Any?): Boolean =
    other is Key<*> && this.name == other.name && this.converter == other.converter &&
      this.default == other.default

  override fun hashCode(): Int = 31 * this.name.hashCode() + this.converter.hashCode()

  override fun toString(): String = this.name

  public companion object {
    public fun boolean(name: String): Key<Boolean?> = Key(name, Converter.boolean)

    public fun boolean(name: String, default: Boolean): Key<Boolean> = Key(name, Converter.boolean, default)

    public fun int(name: String): Key<Int?> = Key(name, Converter.int)

    public fun int(name: String, default: Int): Key<Int> = Key(name, Converter.int, default)

    public fun uint(name: String): Key<UInt?> = Key(name, Converter.uint)

    public fun uint(name: String, default: UInt): Key<UInt> = Key(name, Converter.uint, default)

    public fun long(name: String): Key<Long?> = Key(name, Converter.long)

    public fun long(name: String, default: Long): Key<Long> = Key(name, Converter.long, default)

    public fun ulong(name: String): Key<ULong?> = Key(name, Converter.ulong)

    public fun ulong(name: String, default: ULong): Key<ULong> = Key(name, Converter.ulong, default)

    public fun float(name: String): Key<Float?> = Key(name, Converter.float)

    public fun float(name: String, default: Float): Key<Float> = Key(name, Converter.float, default)

    public fun double(name: String): Key<Double?> = Key(name, Converter.double)

    public fun double(name: String, default: Double): Key<Double> = Key(name, Converter.double, default)

    public fun string(name: String): Key<String?> = Key(name, Converter.string)

    public fun string(name: String, default: String): Key<String> = Key(name, Converter.string, default)

    public fun bytes(name: String): Key<ByteArray?> = Key(name, Converter.bytes)

    public fun bytes(name: String, default: ByteArray): Key<ByteArray> = Key(name, Converter.bytes, default)

    public fun strings(name: String): Key<List<String>?> = Key(name, Converter.strings)

    public fun strings(name: String, default: List<String>): Key<List<String>> = Key(name, Converter.strings, default)

    /** A key whose value is a constant of an enum, stored as its name. */
    public inline fun <reified E : Enum<E>> enum(name: String): Key<E?> =
      Key(name, Converter.enum<E>())

    /** A key whose value is a constant of an enum, stored as its name. */
    public inline fun <reified E : Enum<E>> enum(name: String, default: E): Key<E> =
      Key(name, Converter.enum<E>(), default)
  }
}

/** A key that reads `null` when it has no value. */
public fun <T : Any> Key(name: String, converter: Converter<T>): Key<T?> =
  Key<T?>(name, converter, null)
