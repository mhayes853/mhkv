package io.github.mhayes853.mhkv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LockTest : StoreTest() {
  private val store = this.open()

  @Test
  fun aBlockReturnsItsResult() {
    assertEquals(3, this.store.withExclusiveLock { this.store.set("a", 1); 3 })
    assertEquals(3, this.store.withExclusiveLockOrNull { this.store.withExclusiveLock { 3 } })
    assertNull(this.store.withExclusiveLock { null })
  }

  @Test
  fun aBlockThrowsWhatItThrewAndGivesUpTheLock() {
    val error = IllegalStateException("block")
    assertEquals(error, assertFailsWith<IllegalStateException> { this.store.withExclusiveLock { throw error } })
    assertEquals(error, assertFailsWith<IllegalStateException> { this.store.withExclusiveLockOrNull { throw error } })
    runOnThreads(1) { assertTrue(this.store.set("key", 1)) }
  }

  @Test
  fun listenersHearOfABlockOnceItIsDone() {
    val batches = mutableListOf<Set<String>>()
    this.store.subscribe { batches += it.keys }
    this.store.withExclusiveLockOrNull {
      this.store.set("b", 1)
      this.store.set("a", 1)
      this.store.set("b", 2)
      assertTrue(batches.isEmpty())
    }
    assertEquals(listOf(listOf("b", "a")), batches.map { it.toList() })
  }

  @Test
  fun aStoreThatIsClosedOrSuspendedIsToldApart() {
    val shared = this.open("shared", Mode.MultiProcess)
    shared.set("key", 1)
    shared.suspend()
    this.store.set("key", 1)
    this.store.close()

    for (store in listOf(shared, this.store)) {
      // As in Swift, the block runs, and what it does is turned away.
      assertEquals(null to false, store.withExclusiveLock { store.getInt("key") to store.set("key", 2) })
      assertNull(store.withExclusiveLockOrNull { error("This took no lock.") })
    }

    shared.resume()
    assertEquals(1, shared.withExclusiveLockOrNull { shared.getInt("key") })
  }

  @Test
  fun aStoreClosedInABlockClosesAfterIt() {
    this.store.withExclusiveLockOrNull {
      this.store.close()
      assertTrue(this.store.set("key", 1))
      assertEquals(1, this.store.getInt("key"))
    }
    assertTrue(this.store.isClosed)
    assertFalse(this.store.set("key", 2))
    assertEquals(1, this.open().getInt("key"))
  }

  @Test
  fun aSuspensionInABlockTurnsAwayWhatFollowsIt() {
    val shared = this.open("shared", Mode.MultiProcess)
    shared.withExclusiveLock { shared.suspend() }
    assertTrue(shared.isSuspended)
    assertFalse(shared.set("key", 1))
  }
}
