package io.github.mhayes853.mhkv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Clock
import kotlin.time.Duration.Companion.hours
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.Instant
import kotlin.time.TimeSource

class ConfigurationTest : StoreTest() {
  @Test
  fun aConfigurationStartsWithTheDefaults() {
    val configuration = MMKVConfiguration(this.directory, Mode.MultiProcess)
    assertEquals("mmkv.default", configuration.id)
    assertFalse(configuration.isReadOnly)
    assertNull(configuration.encryption)
    assertEquals(0, configuration.expectedCapacity)
    assertEquals(Compaction.OnDemand, configuration.compaction)
    assertEquals(Recovery.Discard, configuration.recovery)
    assertEquals(
      FileProtection.CompleteUntilFirstUserAuthentication, configuration.fileProtection
    )
    assertFalse(configuration.compareBeforeSet)
    assertNull(configuration.itemSizeLimit)
    assertEquals(Expiry.Never, configuration.defaultExpiry)
    assertEquals(ExternalChanges.Default, configuration.externalChanges)
  }

  @Test
  fun aCopyDiffersOnlyInWhatItSets() {
    val original = MMKVConfiguration(this.directory, Mode.MultiProcess) {
      id = "original"
      isReadOnly = true
      encryption = Encryption.aes256("secret")
      expectedCapacity = 1
      compaction = Compaction.opportunistic()
      recovery = Recovery.Recover
      fileProtection = FileProtection.None
      compareBeforeSet = true
      itemSizeLimit = 2
      defaultExpiry = Expiry.after(1.hours)
      externalChanges = ExternalChanges.Manual
    }
    val copy = original.copy { id = "copy" }
    assertEquals("copy", copy.id)
    assertEquals("original", original.id)
    assertEquals(original.directory, copy.directory)
    assertEquals(original.mode, copy.mode)
    assertEquals(original.isReadOnly, copy.isReadOnly)
    assertEquals(original.encryption, copy.encryption)
    assertEquals(original.expectedCapacity, copy.expectedCapacity)
    assertEquals(original.compaction, copy.compaction)
    assertEquals(original.recovery, copy.recovery)
    assertEquals(original.fileProtection, copy.fileProtection)
    assertEquals(original.compareBeforeSet, copy.compareBeforeSet)
    assertEquals(original.itemSizeLimit, copy.itemSizeLimit)
    assertEquals(original.defaultExpiry, copy.defaultExpiry)
    assertEquals(original.externalChanges, copy.externalChanges)
  }

  @Test
  fun aStoreOpensWithEveryOption() {
    val choices = listOf(
      Compaction.opportunistic(10.milliseconds) to ExternalChanges.NotificationsOnly,
      Compaction.OnDemand to ExternalChanges.polling(50.milliseconds, notifications = false)
    )
    for ((compaction, externalChanges) in choices) {
      val store = this.open("every option", Mode.MultiProcess) {
        encryption = Encryption.aes128(byteArrayOf(1, 2, 3))
        expectedCapacity = 100_000
        this.compaction = compaction
        recovery = Recovery.Recover
        fileProtection = FileProtection.Unchanged
        compareBeforeSet = true
        itemSizeLimit = 1_000
        defaultExpiry = Expiry.after(1.hours)
        this.externalChanges = externalChanges
      }
      store.subscribe { }
      assertTrue(store.byteSize >= 100_000)
      assertTrue(store.set("key", "value"))
      assertTrue(store.isExpiryEnabled)
      store.close()
    }
  }

  @Test
  fun aWriteOfTheSameValueCanBeSkipped() {
    val store = this.open { compareBeforeSet = true }
    store.set("key", "same")
    val size = store.usedByteSize
    assertTrue(store.set("key", "same"))
    assertEquals(size, store.usedByteSize)
    assertTrue(store.set("key", "other"))
    assertTrue(store.usedByteSize > size)
  }

  @Test
  fun anOptionThatIsNotValidIsReportedWhenTheStoreOpens() {
    assertFailsWithStatus(MMKVException.Status.InvalidArgument) {
      this.open { compaction = Compaction.opportunistic((-1).seconds) }
    }
    assertFailsWithStatus(MMKVException.Status.InvalidArgument) {
      this.open(mode = Mode.MultiProcess) { externalChanges = ExternalChanges.polling(0.seconds) }
    }
  }

  @Test
  fun anEncryptionShowsNeitherItsKeyNorChangesToIt() {
    val bytes = byteArrayOf(1, 2, 3)
    val encryption = Encryption.aes128(bytes)
    bytes[0] = 9
    assertEquals(Encryption.aes128(byteArrayOf(1, 2, 3)), encryption)
    assertNotEquals(Encryption.aes256(byteArrayOf(1, 2, 3)), encryption)
    assertEquals("Encryption(AES-128)", encryption.toString())
  }

  @Test
  fun aValueExpires() {
    val store = this.open()
    assertFalse(store.isExpiryEnabled)
    assertTrue(store.set("short", 1, Expiry.after(1.seconds)))
    assertTrue(store.set("past", 1, Expiry.at(Instant.fromEpochSeconds(1))))
    assertTrue(store.set("until", 1, Expiry.at(Clock.System.now() + 1.hours)))
    assertTrue(store.set(Key.int("typed"), 1, Expiry.after(1.seconds)))
    assertTrue(store.set("kept", 1))
    assertTrue(store.isExpiryEnabled)
    assertEquals(5, store.count)

    val start = TimeSource.Monotonic.markNow()
    while (store.count > 2 && start.elapsedNow() < 10.seconds) store.getInt("short")
    assertEquals(setOf("until", "kept"), store.keys())

    store.disableExpiry()
    assertFalse(store.isExpiryEnabled)
    assertEquals(setOf("until", "kept"), store.keys())
  }

  @Test
  fun aWriteCanBeKeptInAStoreWhoseValuesExpire() {
    val store = this.open { defaultExpiry = Expiry.after(1.seconds) }
    store.set("default", 1)
    store.set("kept", 1, Expiry.Never)
    val start = TimeSource.Monotonic.markNow()
    while ("default" in store && start.elapsedNow() < 10.seconds) store.getInt("kept")
    assertEquals(setOf("kept"), store.keys())
  }
}
