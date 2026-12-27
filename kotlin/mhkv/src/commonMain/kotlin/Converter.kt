package io.github.mhayes853.mhkv

import kotlin.enums.enumEntries
import kotlin.reflect.KClass

/**
 * How values of a type are stored.
 *
 * The companion has one for each type a store holds. Make one for a type of your own from those,
 * with [map]:
 *
 * ```kotlin
 * val UserIdConverter = Converter.string.map(::UserId, UserId::value)
 * val userId = Key("userId", UserIdConverter)
 * ```
 *
 * or by implementing this, to store the type differently by its value. The `mhkv-serialization`
 * module makes them from the formats of kotlinx.serialization.
 *
 * What a converter throws is thrown by the read or write that used it. A converter is used from any
 * thread, and a [Key] is equal to another only if their converters are, so share one rather than
 * making it again.
 */
public interface Converter<T : Any> {
  /** Reads the value that [reader] is at, or returns `null` if there is none that is valid. */
  public fun read(reader: ValueReader): T?

  /** Writes [value] with one call to [writer], and returns what that did. */
  public fun write(writer: ValueWriter, value: T): Boolean

  public companion object {
    public val boolean: Converter<Boolean> =
      BuiltIn("boolean", { it.boolean() }, { writer, value -> writer.set(value) })
    public val int: Converter<Int> =
      BuiltIn("int", { it.int() }, { writer, value -> writer.set(value) })
    public val uint: Converter<UInt> =
      BuiltIn("uint", { it.uint() }, { writer, value -> writer.set(value) })
    public val long: Converter<Long> =
      BuiltIn("long", { it.long() }, { writer, value -> writer.set(value) })
    public val ulong: Converter<ULong> =
      BuiltIn("ulong", { it.ulong() }, { writer, value -> writer.set(value) })
    public val float: Converter<Float> =
      BuiltIn("float", { it.float() }, { writer, value -> writer.set(value) })
    public val double: Converter<Double> =
      BuiltIn("double", { it.double() }, { writer, value -> writer.set(value) })
    public val string: Converter<String> =
      BuiltIn("string", { it.string() }, { writer, value -> writer.set(value) })
    public val bytes: Converter<ByteArray> =
      BuiltIn("bytes", { it.bytes() }, { writer, value -> writer.set(value) })
    public val strings: Converter<List<String>> =
      BuiltIn("strings", { it.strings() }, { writer, value -> writer.set(value) })

    /**
     * An integer stored as a `Double`, which is the only number JavaScript reads. Use it for an
     * integer that react-native-mmkv also reads or writes. A number that is not a whole one, or
     * does not fit, reads as missing.
     */
    public val intNumber: Converter<Int> = BuiltIn(
      "intNumber",
      { reader -> reader.double()?.let { number -> number.toInt().takeIf { it.toDouble() == number } } },
      { writer, value -> writer.set(value.toDouble()) }
    )

    /**
     * A [Long] stored as [intNumber] stores an [Int]. One beyond 2 to the power of 53 that a
     * `Double` cannot hold exactly is not stored, and its write returns `false`.
     */
    public val longNumber: Converter<Long> = BuiltIn(
      "longNumber",
      { reader -> reader.double()?.toLongExactly() },
      { writer, value ->
        val number = value.toDouble()
        number.toLongExactly() == value && writer.set(number)
      }
    )

    /** A constant of an enum, stored as its name. A name the enum lacks reads as missing. */
    public inline fun <reified E : Enum<E>> enum(): Converter<E> = enum(E::class, enumEntries<E>())

    @PublishedApi
    internal fun <E : Enum<E>> enum(type: KClass<E>, constants: List<E>): Converter<E> =
      EnumConverter(type, constants)
  }
}

/**
 * A converter that stores a value as another type that this one stores.
 *
 * @param decode Makes a value from what is stored, or returns `null` if it is not valid.
 * @param encode Makes what is stored from a value.
 */
public fun <Stored : Any, T : Any> Converter<Stored>.map(
  decode: (Stored) -> T?, encode: (T) -> Stored
): Converter<T> {
  val stored = this
  return object : Converter<T> {
    override fun read(reader: ValueReader): T? = stored.read(reader)?.let(decode)

    override fun write(writer: ValueWriter, value: T): Boolean = stored.write(writer, encode(value))
  }
}

/** The value as a whole number, or `null` if it is not one that a [Long] holds. */
private fun Double.toLongExactly(): Long? {
  // `Long.MAX_VALUE` is not a `Double`, and the one it rounds to is one more than a `Long` holds.
  // Converting that one back gives `Long.MAX_VALUE`, which looks exact.
  if (this >= TWO_TO_THE_63) return null
  val whole = this.toLong()
  return whole.takeIf { it.toDouble() == this }
}

private const val TWO_TO_THE_63 = 9223372036854775808.0

private class BuiltIn<T : Any>(
  private val name: String,
  private val read: (ValueReader) -> T?,
  private val write: (ValueWriter, T) -> Boolean
) : Converter<T> {
  override fun read(reader: ValueReader): T? = this.read.invoke(reader)

  override fun write(writer: ValueWriter, value: T): Boolean = this.write.invoke(writer, value)

  override fun toString(): String = "Converter.${this.name}"
}

private class EnumConverter<E : Enum<E>>(
  private val type: KClass<E>, private val constants: List<E>
) : Converter<E> {
  override fun read(reader: ValueReader): E? =
    reader.string()?.let { name -> this.constants.find { it.name == name } }

  override fun write(writer: ValueWriter, value: E): Boolean = writer.set(value.name)

  override fun equals(other: Any?): Boolean = other is EnumConverter<*> && this.type == other.type

  override fun hashCode(): Int = this.type.hashCode()

  override fun toString(): String = "Converter.enum<${this.type.simpleName}>()"
}
