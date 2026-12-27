package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.MMKVException.Status
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.hours

/** Directories, backups, maintenance, and the statuses they report. */
class DirectoryTest : StoreTest() {
  @Test
  fun aDirectoryKnowsAndRemovesItsStores() {
    assertFalse(this.directory.containsStore("a"))
    assertFalse(this.directory.removeStore("a"))
    for (id in listOf("a", "b", "c")) this.open(id).apply { set("key", 1) }.close()
    assertTrue(this.directory.containsStore("a"))
    assertTrue(this.directory.isStoreValid("a"))
    assertTrue(this.directory.removeStore("a"))
    assertFalse(this.directory.containsStore("a"))
    assertEquals(2, this.directory.removeAllStores())
    assertEquals(0, this.directory.removeAllStores())
  }

  @Test
  fun everyTemporaryDirectoryIsAnotherOne() {
    assertNotEquals(MMKVDirectory.temporary(), MMKVDirectory.temporary())
    assertEquals(MMKVDirectory("/a"), MMKVDirectory("/a"))
    assertEquals("/data/files/mmkv", MMKVDirectory.reactNative("/data/files/").path)
  }

  @Test
  fun aDirectoryBacksUpAndRestoresItsStores() {
    for (id in listOf("a", "b")) this.open(id).apply { set("key", "$id 1") }.close()
    assertTrue(this.directory.backUpStore("a", this.backups))
    assertFalse(this.directory.backUpStore("missing", this.backups))
    assertEquals(2, this.directory.backUpAllStores(this.backups))
    for (id in listOf("a", "b")) this.open(id).apply { set("key", "$id 2") }.close()

    assertTrue(this.directory.restoreStore("a", this.backups))
    assertFalse(this.directory.restoreStore("missing", this.backups))
    this.open("a").apply { assertEquals("a 1", getString("key")) }.close()
    this.open("b").apply { assertEquals("b 2", getString("key")) }.close()
    assertEquals(2, this.directory.restoreAllStores(this.backups))
    this.open("b").apply { assertEquals("b 1", getString("key")) }.close()
  }

  @Test
  fun aStoreBacksUpAndRestoresItself() {
    val store = this.open()
    assertFalse(store.restore(this.backups))
    store.set("key", 1)
    store.backUp(this.backups)
    store.set("key", 2)
    assertTrue(store.restore(this.backups))
    assertEquals(1, store.getInt("key"))
  }

  @Test
  fun maintenanceKeepsEveryValue() {
    val store = this.open()
    store.set("large", ByteArray(1_000_000))
    store.set("key", 1)
    store.remove("large")
    val size = store.byteSize
    assertTrue(store.usedByteSize in 1..size)
    store.trim()
    assertTrue(store.byteSize < size)
    store.releaseMemory()
    store.sync()
    assertEquals(1, store.getInt("key"))
  }

  @Test
  fun aStoreIsEncryptedAgainAndDecrypted() {
    val aes128 = Encryption.aes128("secret")
    val aes256 = Encryption.aes256("other secret")
    val store = this.open()
    store.set("key", "value")
    store.rekey(aes128)
    store.close()
    this.open { encryption = aes128 }.apply {
      assertEquals("value", getString("key"))
      rekey(aes256)
    }.close()
    this.open { encryption = aes256 }.apply {
      assertEquals("value", getString("key"))
      rekey(null)
    }.close()
    assertEquals("value", this.open().getString("key"))
  }

  // Statuses

  @Test
  fun aStoreThatCannotBeOpenedSaysWhy() {
    assertFailsWithStatus(Status.OpenFailed) { this.open("") }
    assertFailsWithStatus(Status.OpenFailed) { this.open(directory = this.pathOfAFile()) }
    this.open("shared")
    assertFailsWithStatus(Status.OpenFailed) { this.open("shared") { isReadOnly = true } }
    for (key in listOf(ByteArray(0), ByteArray(17))) {
      assertFailsWithStatus(Status.InvalidEncryptionKey) {
        this.open("encrypted") { encryption = Encryption.aes128(key) }
      }
    }
  }

  @Test
  fun aStoreDoesNotOpenWithAnotherKeyThanItsOwn() {
    val failures = mutableListOf<IntegrityFailure>()
    val subscription = MMKVStore.subscribeToIntegrityFailures { failures += it }
    // One store in about a thousand happens to decode with the wrong key, and opens.
    val statuses = (1..5).mapNotNull { number ->
      this.open("encrypted $number") { encryption = Encryption.aes256("secret") }.apply { set("key", 1) }.close()
      runCatching {
        this.open("encrypted $number") { encryption = Encryption.aes256("other") }.close()
      }.exceptionOrNull()
    }.map { (it as MMKVException).status }
    subscription.cancel()
    subscription.cancel()

    assertTrue(statuses.isNotEmpty())
    assertEquals(setOf(Status.WrongEncryptionKey), statuses.toSet())
    assertEquals(statuses.size, failures.count { it.kind == IntegrityFailure.Kind.WrongEncryptionKey })
    assertTrue(failures.all { it.storeId.startsWith("encrypted ") })
  }

  @Test
  fun aReadOnlyStoreIsNotRewritten() {
    this.open().apply {
      set("key", 1, Expiry.after(1.hours))
      backUp(backups)
    }.close()
    val store = this.open { isReadOnly = true }
    assertFailsWithStatus(Status.RekeyFailed) { store.rekey(Encryption.aes128("secret")) }
    assertFailsWithStatus(Status.DisableExpiryFailed) { store.disableExpiry() }
    assertFailsWithStatus(Status.RestoreFailed) { store.restore(this.backups) }
    assertEquals(1, store.getInt("key"))
  }

  @Test
  fun anOpenStoreIsNotRemovedOrReplaced() {
    this.open("closed").close()
    val store = this.open("open")
    store.set("key", 1)
    assertFailsWithStatus(Status.StoreIsOpen) { this.directory.removeStore("open") }
    assertFailsWithStatus(Status.StoresAreOpen) { this.directory.removeAllStores() }
    assertFalse(this.directory.containsStore("closed"))
    assertEquals(1, store.getInt("key"))
  }

  @Test
  fun aBackupThatCannotBeMadeOrUsedSaysWhy() {
    val file = this.pathOfAFile()
    val insideAFile = MMKVDirectory("${file.path}/stores")
    val store = this.open("settings")
    store.set("key", 1)
    assertFailsWithStatus(Status.DirectoryUnreadable) { file.removeAllStores() }
    assertFailsWithStatus(Status.BackupIsStoreDirectory) { store.backUp(this.directory) }
    assertFailsWithStatus(Status.BackupFailed) { store.backUp(file) }
    assertFailsWithStatus(Status.StoresNotBackedUp) { this.directory.backUpAllStores(file) }

    store.backUp(this.backups)
    assertFailsWithStatus(Status.RestoreFailed) { insideAFile.restoreStore("settings", this.backups) }
    assertFailsWithStatus(Status.StoresNotRestored) { insideAFile.restoreAllStores(this.backups) }
  }

  @Test
  fun aStoreThatIsSuspendedOrClosedSaysSo() {
    val suspended = this.open("suspended", Mode.MultiProcess).apply { suspend() }
    val closed = this.open("closed").apply { close() }
    for (id in listOf("suspended", "closed")) {
      this.open(id, directory = this.backups).apply { set("key", 1) }.close()
    }
    val states = listOf(suspended to Status.StoreIsSuspended, closed to Status.StoreIsClosed)
    for ((store, status) in states) {
      assertFailsWithStatus(status) { store.sync() }
      assertFailsWithStatus(status) { store.rekey(null) }
      assertFailsWithStatus(status) { store.disableExpiry() }
      assertFailsWithStatus(status) { store.backUp(this.backups) }
      assertFailsWithStatus(status) { store.restore(this.backups) }
    }
    assertNull(suspended.getInt("key"))
  }

  @Test
  fun anUnknownCodeKeepsItsNumber() {
    val error = MMKVException(999)
    assertEquals(Status.UnknownError, error.status)
    assertEquals(999, error.code)
  }

  @Test
  fun everyStatusHasAMessageOfItsOwn() {
    val messages = Status.entries.map { MMKVException(it.code).message!! }
    assertEquals(messages.size, messages.toSet().size)
    assertTrue(messages.none { it.isBlank() })
  }
}
