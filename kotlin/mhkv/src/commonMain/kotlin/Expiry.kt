package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.raw.MHKV_EXPIRY_DEFAULT
import io.github.mhayes853.mhkv.raw.raw
import kotlin.time.Duration
import kotlin.time.DurationUnit
import kotlin.time.Instant

/**
 * How long a store keeps a value.
 *
 * ```kotlin
 * store.set("otp", "123456", expiry = Expiry.after(30.seconds))
 * ```
 *
 * An expired key reads as if it had been removed. Nothing reports the moment a key expires, so a
 * listener hears nothing until the key is next written or removed.
 *
 * The store records the second a key expires at, by the device's clock, so changing the clock moves
 * every expiry with it. The first write that expires switches the store's file to a format that
 * react-native-mmkv has no option for: see [MMKVStore.disableExpiry].
 */
public class Expiry private constructor(internal val bits: Long, private val description: String) {
  override fun equals(other: Any?): Boolean = other is Expiry && this.bits == other.bits

  override fun hashCode(): Int = this.bits.hashCode()

  override fun toString(): String = "Expiry(${this.description})"

  public companion object {
    /** The value is kept until it is removed. */
    public val Never: Expiry = Expiry(raw.mhkv_expiry_never(), "never")

    /**
     * The value is kept for [duration] from the moment it is written, rounded up to a whole second.
     * The shortest a value is kept for is one second.
     */
    public fun after(duration: Duration): Expiry =
      Expiry(raw.mhkv_expiry_after(duration.toDouble(DurationUnit.SECONDS)), "after $duration")

    /**
     * The value is kept until [instant]. A value written after that moment is kept for one second.
     */
    public fun at(instant: Instant): Expiry {
      val seconds = instant.epochSeconds + instant.nanosecondsOfSecond / 1e9
      return Expiry(raw.mhkv_expiry_at(seconds), "at $instant")
    }
  }
}

/** The expiry as the library takes it. `null` is the store's `defaultExpiry`. */
internal fun Expiry?.bitsOrDefault(): Long = this?.bits ?: MHKV_EXPIRY_DEFAULT
