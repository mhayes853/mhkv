package io.github.mhayes853.mhkv

import io.github.mhayes853.mhkv.ChangeBatch.WholeStore.Reason
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertSame
import kotlin.test.assertTrue

class ChangeTest : StoreTest() {
  private val store = this.open()
  private val batches = mutableListOf<ChangeBatch>()

  private fun changedKeys(): List<Set<String>> = this.batches.map { it.keys }

  @Test
  fun eachOperationIsOneBatch() {
    this.store.subscribe { this.batches += it }
    this.store.set("a", 1)
    this.store.set("b", 1)
    this.store.removeAll(listOf("b", "a"))
    this.store.remove("missing")
    assertEquals(listOf(setOf("a"), setOf("b"), setOf("a", "b")), this.changedKeys())
    for (batch in this.batches) {
      assertIs<ChangeBatch.LocalKeys>(batch)
      assertFalse(batch.isExternal)
      assertSame(this.store, batch.store)
    }
  }

  @Test
  fun aKeySubscriptionHearsOnlyOfItsKey() {
    this.store.subscribe("a") { this.batches += it }
    this.store.subscribe(Key.int("a")) { this.batches += it }
    this.store.set("b", 1)
    assertTrue(this.batches.isEmpty())
    this.store.withExclusiveLock {
      this.store.set("a", 1)
      this.store.set("b", 2)
    }
    assertEquals(listOf(setOf("a"), setOf("a")), this.changedKeys())
  }

  @Test
  fun aSubscriptionToSeveralKeysHearsOfThemTogether() {
    this.store.subscribe(Key.int("a"), Key.string("b")) { this.batches += it }
    this.store.set("c", 1)
    this.store.set("a", 1)
    this.store.withExclusiveLock {
      this.store.set("c", 2)
      this.store.set("b", "2")
      this.store.set("a", 2)
    }
    this.store.close()
    assertEquals(listOf(setOf("a"), setOf("a", "b"), emptySet()), this.changedKeys())
    assertIs<ChangeBatch.WholeStore>(this.batches.last())
  }

  @Test
  fun aSubscriptionUnderAPrefixHearsOfItAndTheKeysUnderIt() {
    this.store.subscribeUnder("a") { this.batches += it }
    this.store.subscribeUnder("a", separator = "/") { this.batches += it }
    this.store.set("ab", 1)
    this.store.set("a.b", 1)
    this.store.set("a/b", 1)
    this.store.set("a", 1)
    assertEquals(listOf(setOf("a.b"), setOf("a/b"), setOf("a"), setOf("a")), this.changedKeys())
  }

  @Test
  fun aBatchHasTheCandidatesThatKeysUnderFinds() {
    this.store.subscribe { this.batches += it }
    val names = listOf("a", "a.", "a.b", "a.b.c", "ab", "b", ".a", "é", "é.x")
    for (name in names) {
      this.store.clear()
      this.batches.clear()
      this.store.set(name, 1)
      val batch = this.batches.single()
      assertTrue(batch.hasChangeCandidate(name))
      assertTrue(batch.hasChangeCandidate(Key.int(name)))
      assertFalse(batch.hasChangeCandidate("other"))
      for (prefix in names + "") {
        for (separator in listOf(".", "b", "")) {
          assertEquals(
            this.store.keysUnder(prefix, separator).isNotEmpty(),
            batch.hasChangeCandidatesUnder(prefix, separator),
            "'$name' under '$prefix' with '$separator'"
          )
        }
      }
    }
  }

  @Test
  fun aChangeToTheWholeStoreSaysWhy() {
    val shared = this.open("shared", Mode.MultiProcess)
    shared.set("key", 1)
    shared.backUp(this.backups)
    shared.subscribe { this.batches += it }
    assertTrue(shared.restore(this.backups))
    shared.suspend()
    shared.resume()
    shared.close()

    assertEquals(
      listOf(Reason.RestoredFromBackup, Reason.Resumed, Reason.Closed),
      this.batches.map { assertIs<ChangeBatch.WholeStore>(it).reason }
    )
    for (batch in this.batches) {
      assertTrue(batch.keys.isEmpty())
      assertTrue(batch.hasChangeCandidate("anything"))
      assertTrue(batch.hasChangeCandidatesUnder("anything"))
    }
  }

  @Test
  fun aListenerHearsAChangeMadeThroughAnotherStoreOverTheSameFiles() {
    val other = this.open()
    this.store.subscribe { this.batches += it }
    assertTrue(other.set("key", 1))
    assertEquals(1, this.store.getInt("key"))
    assertEquals(listOf(setOf("key")), this.changedKeys())
    assertSame(this.store, this.batches.single().store)

    other.close()
    assertTrue(this.store.isClosed)
    assertEquals(Reason.Closed, assertIs<ChangeBatch.WholeStore>(this.batches.last()).reason)
  }

  @Test
  fun aListenerMayUseTheStore() {
    this.store.subscribe("a") { batch ->
      // The store is closed after the test, and `a` is missing by then.
      batch.store.getInt("a")?.let { batch.store.set("copy", it) }
      batch.store.withExclusiveLock { batch.store.set("locked", true) }
    }
    this.store.set("a", 5)
    assertEquals(5, this.store.getInt("copy"))
    assertEquals(true, this.store.getBoolean("locked"))
  }

  @Test
  fun aListenerMayCloseItsOwnSubscriptionAndAnother() {
    lateinit var first: Subscription
    lateinit var second: Subscription
    var calls = 0
    first = this.store.subscribe { calls += 1; first.close(); second.close() }
    second = this.store.subscribe { calls += 1; first.close(); second.close() }
    this.store.set("key", 1)
    val callsForTheFirst = calls
    assertTrue(callsForTheFirst in 1..2)
    this.store.set("key", 2)
    assertEquals(callsForTheFirst, calls)
  }

  @Test
  fun aSubscriptionCanBeClosedTwiceAndAfterItsStoreIsClosed() {
    val detached = this.store.subscribe { this.batches += it }
    detached.close()
    detached.close()
    this.store.set("key", 1)
    assertTrue(this.batches.isEmpty())

    val attached = this.store.subscribe { this.batches += it }
    this.store.close()
    this.store.set("key", 2)
    assertEquals(1, this.batches.size)
    attached.close()
    attached.close()
    this.store.subscribe { this.batches += it }.close()
  }

  @Test
  fun closingAnotherHandleDeliversTheFinalBatchEvenWhenTheListenerClosesAgain() {
    val other = this.open()
    lateinit var subscription: Subscription
    subscription = this.store.subscribeUnder("user") {
      subscription.close()
      this.batches += it
    }
    other.close()
    assertEquals(Reason.Closed, assertIs<ChangeBatch.WholeStore>(this.batches.single()).reason)
    subscription.close()
    this.store.subscribe("user") { this.batches += it }.use { }
    assertEquals(1, this.batches.size)
  }

  @Test
  fun aListenerMayCloseTheStore() {
    this.store.subscribe { this.batches += it; it.store.close() }
    assertTrue(this.store.set("key", 1))
    assertTrue(this.store.isClosed)
    assertEquals(2, this.batches.size)
  }

  @Test
  fun aSubscriptionThatIsLetGoOfCarriesOn() {
    this.store.subscribe { this.batches += it }
    collectGarbage()
    this.store.set("key", 1)
    assertEquals(1, this.batches.size)
  }

  @Test
  fun whatAListenerThrowsDoesNotReachTheWrite() {
    val failing = listOf(
      this.store.subscribe { error("listener") },
      this.store.subscribe(Key.int("key"), Key.int("other")) { error("listener of keys") }
    )
    this.store.subscribe { this.batches += it }
    val errors = collectingUncaught {
      assertTrue(this.store.set("key", 1))
      assertEquals(4, this.store.withExclusiveLock { this.store.set("key", 2); 4 })
    }
    failing.forEach { it.close() }
    assertEquals(
      listOf("listener", "listener", "listener of keys", "listener of keys"),
      errors.map { it.message!! }.sorted()
    )
    assertEquals(2, this.batches.size)
  }

  @Test
  fun observingAKeyGivesItsValueAtOnceAndAfterEachChange() {
    val volume = Key.double("volume", 0.5)
    val values = mutableListOf<Double>()
    this.store.observe(volume) { values += it }.use {
      this.store[volume] = 1.0
      this.store.set("other", 1)
      this.store.remove(volume)
    }
    this.store[volume] = 2.0
    assertEquals(listOf(0.5, 1.0, 0.5), values)
  }

  @Test
  fun whatTheFirstValueThrowsIsThrownAndEndsTheSubscription() {
    var calls = 0
    assertFailsWith<IllegalStateException> {
      this.store.observe(Key.int("key", 0)) { calls += 1; error("first") }
    }
    this.store.set("key", 1)
    assertEquals(1, calls)
  }
}
