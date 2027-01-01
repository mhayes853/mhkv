package io.github.mhayes853.mhkv

import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What takes a file to damage, another process, or a virtual thread. */
class JvmStoreTest : StoreTest() {
  private fun damage(file: File, vararg ranges: IntRange) = RandomAccessFile(file, "rw").use {
    for (range in ranges) {
      it.seek(range.first.toLong())
      it.write(ByteArray(range.count()) { -1 })
    }
  }

  /** The kinds of failure that opening a store reports, once its checksum file is damaged. */
  private fun failuresAfterDamage(vararg ranges: IntRange): List<IntegrityFailure.Kind> {
    val id = "damaged"
    this.open(id).apply { set("key", "value") }.close()
    this.damage(File(this.directory.path, "$id.crc"), *ranges)
    val failures = mutableListOf<IntegrityFailure>()
    MMKVStore.subscribeToIntegrityFailures { failures += it }.use {
      this.open(id).count
    }
    return failures.filter { it.storeId == id }.map { it.kind }
  }

  @Test
  fun `a file that fails its checksum is reported`() {
    assertEquals(listOf(IntegrityFailure.Kind.Checksum), this.failuresAfterDamage(0..3, 32..39))
  }

  @Test
  fun `a file of another length than it records is reported`() {
    assertEquals(listOf(IntegrityFailure.Kind.FileLength), this.failuresAfterDamage(28..35))
  }

  @Test
  fun `a damaged backup is not restored`() {
    val store = this.open("settings")
    store.set("theme", "dark")
    store.backUp(this.backups)
    this.damage(File(this.backups.path, "settings"), 4..11)
    store.set("theme", "light")

    assertFailsWithStatus(MMKVException.Status.BackupInvalid) { store.restore(this.backups) }
    assertFailsWithStatus(MMKVException.Status.BackupInvalid) {
      this.directory.restoreAllStores(this.backups)
    }
    assertEquals("light", store.getString("theme"))
  }

  @Test
  fun `a listener hears of a change made by another process`() {
    val store = this.open("shared", Mode.MultiProcess)
    store.set("mine", 1)
    val heard = CountDownLatch(1)
    val batches = mutableListOf<ChangeBatch>()
    store.subscribe("theirs") { batches += it; heard.countDown() }

    val process = ProcessBuilder(
      File(System.getProperty("java.home"), "bin/java").path, "-cp", System.getProperty("java.class.path"),
      "io.github.mhayes853.mhkv.OtherProcess", this.directory.path
    ).inheritIO().start()
    assertTrue(process.waitFor(30, TimeUnit.SECONDS))
    assertEquals(0, process.exitValue())

    assertTrue(heard.await(10, TimeUnit.SECONDS))
    val batch = batches.first()
    assertTrue(batch.isExternal)
    assertIs<ChangeBatch.ExternalKeys>(batch)
    assertEquals(setOf("theirs"), batch.keys)
    assertEquals(2, store.getInt("theirs"))
  }

  @Test
  fun `virtual threads take turns with the lock`() {
    // Only Java 21 and later have them, and this compiles for Java 11.
    val startVirtualThread = runCatching {
      Thread::class.java.getMethod("startVirtualThread", Runnable::class.java)
    }.getOrNull() ?: return
    val store = this.open()
    val counter = Key.int("counter", 0)
    val threads = List(64) {
      startVirtualThread.invoke(
        null,
        Runnable {
          repeat(20) {
            store.withExclusiveLockOrNull {
              val count = store[counter]
              Thread.yield()
              store[counter] = count + 1
            }
          }
        }
      ) as Thread
    }
    threads.forEach { it.join(30_000) }
    assertEquals(64 * 20, store[counter])
  }

  @Test
  fun `a store left in a block by an error can be used from another thread`() {
    val store = this.open()
    assertNull(runCatching { store.withExclusiveLock<Unit> { throw StackOverflowError() } }.getOrNull())
    runOnThreads(1) { assertTrue(store.set("key", 1)) }
  }
}

/** A program that changes the store the test above listens to. */
object OtherProcess {
  @JvmStatic
  fun main(arguments: Array<String>) {
    MMKVStore.open(MMKVDirectory(arguments[0]), Mode.MultiProcess) { id = "shared" }.use {
      check(it.set("theirs", 2))
    }
  }
}
