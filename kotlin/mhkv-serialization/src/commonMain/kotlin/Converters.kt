package io.github.mhayes853.mhkv.serialization

import io.github.mhayes853.mhkv.Converter
import io.github.mhayes853.mhkv.Key
import io.github.mhayes853.mhkv.map
import kotlinx.serialization.BinaryFormat
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialFormat
import kotlinx.serialization.StringFormat
import kotlinx.serialization.serializer

/**
 * A key whose value is stored in [format], and that reads `null` when it has none:
 *
 * ```kotlin
 * @Serializable
 * data class Profile(val name: String, val visits: Int)
 *
 * val profile = Key.serializable<Profile>("profile", Json)
 * store[profile] = Profile("blob", visits = 1)
 * ```
 *
 * Reading a value that [format] cannot decode throws what the format throws, which is a
 * `SerializationException` or another `IllegalArgumentException`.
 */
public inline fun <reified T : Any> Key.Companion.serializable(
  name: String, format: StringFormat
): Key<T?> = Key(name, format.converter<T>())

/** A key whose value is stored in [format]. Its [default] is only for a key that has no value. */
public inline fun <reified T : Any> Key.Companion.serializable(
  name: String, format: StringFormat, default: T
): Key<T> = Key(name, format.converter<T>(), default)

/** A key whose value is stored in [format], and that reads `null` when it has none. */
public inline fun <reified T : Any> Key.Companion.serializable(
  name: String, format: BinaryFormat
): Key<T?> = Key(name, format.converter<T>())

/** A key whose value is stored in [format]. Its [default] is only for a key that has no value. */
public inline fun <reified T : Any> Key.Companion.serializable(
  name: String, format: BinaryFormat, default: T
): Key<T> = Key(name, format.converter<T>(), default)

/** Stores values as the strings this format encodes them as, such as `Json.converter<Profile>()`. */
public inline fun <reified T : Any> StringFormat.converter(): Converter<T> =
  this.converter(this.serializersModule.serializer<T>())

/** Stores values as the strings this format encodes them as with [serializer]. */
public fun <T : Any> StringFormat.converter(serializer: KSerializer<T>): Converter<T> =
  FormatConverter(
    this, serializer,
    Converter.string.map(
      { this.decodeFromString(serializer, it) }, { this.encodeToString(serializer, it) }
    )
  )

/** Stores values as the bytes this format encodes them as, such as `Cbor.converter<Profile>()`. */
public inline fun <reified T : Any> BinaryFormat.converter(): Converter<T> =
  this.converter(this.serializersModule.serializer<T>())

/** Stores values as the bytes this format encodes them as with [serializer]. */
public fun <T : Any> BinaryFormat.converter(serializer: KSerializer<T>): Converter<T> =
  FormatConverter(
    this, serializer,
    Converter.bytes.map(
      { this.decodeFromByteArray(serializer, it) }, { this.encodeToByteArray(serializer, it) }
    )
  )

/** A converter that is equal to another of the same format and serializer, so that their keys are. */
private class FormatConverter<T : Any>(
  private val format: SerialFormat, private val serializer: KSerializer<T>, converter: Converter<T>
) : Converter<T> by converter {
  override fun equals(other: Any?): Boolean =
    other is FormatConverter<*> && this.format == other.format && this.serializer == other.serializer

  override fun hashCode(): Int = 31 * this.format.hashCode() + this.serializer.hashCode()

  override fun toString(): String =
    "${this.format::class.simpleName}.converter<${this.serializer.descriptor.serialName}>()"
}
