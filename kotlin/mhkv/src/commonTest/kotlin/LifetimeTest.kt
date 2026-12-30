package io.github.mhayes853.mhkv

import kotlin.concurrent.atomics.AtomicInt
import kotlin.concurrent.atomics.ExperimentalAtomicApi
import kotlin.concurrent.atomics.plusAssign
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalAtomicApi::class)
class LifetimeTest : StoreTest() {
  @Test
  fun aClosedStoreCanStillBeCalled() {
    val store = this.open()
    store.use { it.set("key", 1) }
    assertTrue(store.isClosed)
    store.close()

    assertNull(store.getInt("key"))
    assertNull(store.getString("key"))
    assertNull(store.valueSize("key"))
    assertEquals(7, store[Key.int("key", 7)])
    assertFalse(store.set("key", 2))
    assertFalse(store.remove("key"))
    assertFalse("key" in store)
    assertEquals(0, store.count)
    assertEquals(emptySet(), store.keys())
    store.clear()
    store.trim()
    store.releaseMemory()
    store.suspend()
    store.resume()
    store.checkForExternalChanges()
    assertFalse(store.isSuspended)

    assertEquals(1, this.open().getInt("key"))
  }

  @Test
  fun aSuspendedStoreTurnsEverythingAwayUntilItIsResumed() {
    val store = this.open(mode = Mode.MultiProcess)
    store.set("key", 1)
    store.suspend()
    assertTrue(store.isSuspended)
    assertNull(store.getInt("key"))
    assertFalse(store.set("key", 2))
    assertFalse(store.set(Key.int("missing"), null))
    store.resume()
    assertFalse(store.isSuspended)
    assertEquals(1, store.getInt("key"))
  }

  @Test
  fun suspendingASingleProcessStoreDoesNothing() {
    val store = this.open()
    store.suspend()
    assertFalse(store.isSuspended)
    assertTrue(store.set("key", 1))
  }

  @Test
  fun aStoreThatNothingRefersToIsFreedAndItsFilesStayOpen() {
    this.open().set("key", 1)
    repeat(300) { index ->
      // Nothing but the call itself refers to each of these.
      assertEquals(1, MMKVStore.open(this.directory, Mode.SingleProcess).getInt("key"))
      if (index % 50 == 0) collectGarbage()
    }
    collectGarbage()
    assertFailsWithStatus(MMKVException.Status.StoreIsOpen) {
      this.directory.removeStore(MMKVStore.DEFAULT_ID)
    }
  }

  @Test
  fun aTemporaryStoreIsNewEachTime() {
    MMKVStore.openTemporary().use { first ->
      MMKVStore.openTemporary { id = "named" }.use { second ->
        assertTrue(first.set("key", 1))
        assertNull(second.getInt("key"))
        assertEquals("named", second.configuration.id)
        assertEquals(Mode.SingleProcess, second.configuration.mode)
      }
    }
  }

  @Test
  fun threadsLoseNothing() {
    val store = this.open()
    val counter = Key.int("counter", 0)
    val lastHeard = AtomicInt(0)
    val keysHeard = AtomicInt(0)
    store.subscribe("counter") { lastHeard.store(it.store[counter]) }
    store.subscribe { batch -> keysHeard += batch.keys.count { it != counter.name } }
    runOnThreads(8) { thread ->
      repeat(200) { index ->
        assertTrue(store.set("$thread.$index", "value $thread $index"))
        assertEquals("value $thread $index", store.getString("$thread.$index"))
        assertTrue(store.update(counter) { it + 1 })
      }
    }
    assertEquals(1_600, store[counter])
    assertEquals(1_601, store.count)
    // Changes that are made while another thread holds the lock can reach a listener together.
    assertEquals(1_600, keysHeard.load())
    assertTrue(lastHeard.load() in 1..1_600)
  }

  @Test
  fun threadsReadWholeValuesThatOthersReplace() {
    val store = this.open()
    val values = List(8) { thread -> "$thread".repeat(1 + thread * 700) }.toSet()
    store.set("key", values.first())
    runOnThreads(8) { thread ->
      repeat(300) {
        if (thread % 2 == 0) store.set("key", values.elementAt(thread))
        assertTrue(store.getString("key") in values)
      }
    }
  }

  @Test
  fun threadsOpenAndCloseSubscriptionsWhileOthersWriteAndOneClosesTheStore() {
    val store = this.open()
    runOnThreads(8) { thread ->
      repeat(200) { index ->
        if (thread % 2 == 0) store.set("key", index) else store.subscribe { it.store.getInt("key") }.close()
        if (thread == 7 && index == 150) store.close()
      }
    }
    assertTrue(store.isClosed)
  }
}
