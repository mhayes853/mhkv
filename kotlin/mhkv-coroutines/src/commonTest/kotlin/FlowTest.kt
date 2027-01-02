package io.github.mhayes853.mhkv.coroutines

import io.github.mhayes853.mhkv.ChangeBatch
import io.github.mhayes853.mhkv.Converter
import io.github.mhayes853.mhkv.Key
import io.github.mhayes853.mhkv.MMKVDirectory
import io.github.mhayes853.mhkv.MMKVStore
import io.github.mhayes853.mhkv.Mode
import io.github.mhayes853.mhkv.map
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.takeWhile
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext

@OptIn(ExperimentalCoroutinesApi::class)
class FlowTest {
  private val store = MMKVStore.open(MMKVDirectory.temporary(), Mode.MultiProcess)
  private val count = Key.int("count", 0)
  private val name = Key.string("name")

  @AfterTest
  fun closeStore() = this.store.close()

  /** Collects into [received] whatever the flow has emitted each time the test asks. */
  private fun <T> TestScope.collecting(flow: Flow<T>, received: MutableList<T>): Job =
    this.backgroundScope.launch(UnconfinedTestDispatcher(this.testScheduler)) {
      flow.collect { received += it }
    }

  @Test
  fun changesAreEmittedUntilTheStoreIsClosed() = runTest {
    val received = mutableListOf<ChangeBatch>()
    val job = this.collecting(store.changes(), received)
    store[count] = 1
    store.withExclusiveLock {
      store[count] = 2
      store[name] = "blob"
    }
    store.close()
    runCurrent()
    assertEquals(listOf(setOf("count"), setOf("count", "name"), emptySet()), received.map { it.keys })
    assertIs<ChangeBatch.WholeStore>(received.last())
    assertTrue(job.isCompleted)
  }

  @Test
  fun aSlowCollectorMissesNoChange() = runTest {
    // Collected on the test's own dispatcher, which runs nothing until the test lets it.
    val received = mutableListOf<ChangeBatch>()
    val job = this.launch { store.changes().collect { received += it } }
    runCurrent()
    repeat(1_000) { store.set("$it", it) }
    assertTrue(received.isEmpty())
    store.close()
    job.join()
    assertEquals(1_001, received.size)
  }

  @Test
  fun aCollectorChoosesWhatIsBuffered() = runTest {
    val changes = store.changes()
    val flows = listOf(
      changes.conflate(), changes.buffer(2, BufferOverflow.DROP_OLDEST), changes.buffer(2)
    )
    val received = flows.map { mutableListOf<Set<String>>() }
    val jobs = flows.zip(received) { flow, keys -> this.launch { flow.collect { keys += it.keys } } }
    runCurrent()
    for (key in listOf("a", "b", "c", "d")) store.set(key, 1)
    runCurrent()
    jobs.forEach { it.cancel() }
    // The first goes to a collector that is waiting. A buffer that would suspend misses nothing.
    assertEquals(
      listOf(listOf("a", "d"), listOf("a", "c", "d"), listOf("a", "b", "c", "d")),
      received.map { it.flatten() }
    )
  }

  @Test
  fun aClosedStoreHasNoChangesOrValues() = runTest {
    store.close()
    assertEquals(emptyList(), store.changes().toList())
    assertEquals(emptyList(), store.values(count).toList())
  }

  @Test
  fun aCollectorThatStopsEndsItsSubscription() = runTest {
    val received = mutableListOf<Any?>()
    val jobs = listOf(
      this.collecting(store.changes(), received), this.collecting(store.values(count), received)
    )
    jobs.forEach { it.cancel() }
    runCurrent()
    received.clear()
    store[count] = 1
    runCurrent()
    assertEquals(emptyList(), received)
  }

  @Test
  fun theValueIsEmittedAtOnceAndAfterEachChange() = runTest {
    val received = mutableListOf<Int>()
    val job = this.collecting(store.values(count), received)
    store[count] = 1
    store.set("other", 1)
    store.remove(count)
    // The value the store no longer has is not emitted as the default.
    store[count] = 3
    store.close()
    runCurrent()
    assertEquals(listOf(0, 1, 0, 3), received)
    assertTrue(job.isCompleted)
  }

  @Test
  fun aMissingValueIsEmittedAsNull() = runTest {
    val received = mutableListOf<String?>()
    this.collecting(store.values(name), received)
    store[name] = "blob"
    store[name] = null
    assertEquals(listOf(null, "blob", null), received)
  }

  @Test
  fun aSlowCollectorReceivesTheLatestValue() = runTest {
    val received = mutableListOf<Int>()
    val job = this.launch { store.values(count).takeWhile { it < 100 }.collect { received += it } }
    runCurrent()
    for (value in 1..100) store[count] = value
    job.join()
    assertEquals(listOf(0), received)
  }

  @Test
  fun nothingIsEmittedWhileTheStoreIsSuspended() = runTest {
    store[count] = 1
    store.suspend()
    val received = mutableListOf<Int>()
    this.collecting(store.values(count), received)
    assertEquals(emptyList(), received)
    store.resume()
    assertEquals(listOf(1), received)
  }

  @Test
  fun severalKeysAreReadTogether() = runTest {
    val received = mutableListOf<Pair<Int, String?>>()
    this.collecting(store.values(count, name) { it[count] to it[name] }, received)
    store.withExclusiveLock {
      store[count] = 1
      store[name] = "one"
    }
    store.set("other", 1)
    assertEquals(listOf(0 to null, 1 to "one"), received)
  }

  @Test
  fun whatAConverterThrowsFailsTheFlow() = runTest {
    val strict = Key("strict", Converter.int.map({ check(it >= 0) { "negative" }; it }, { it }))
    val failure = this.async { assertFailsWith<IllegalStateException> { store.values(strict).toList() } }
    runCurrent()
    store.set("strict", -1)
    assertEquals("negative", failure.await().message)
  }

  @Test
  fun aFlowIsCollectedAcrossThreads() = runTest {
    val state = store.values(count).flowOn(Dispatchers.Default)
      .stateIn(this.backgroundScope, SharingStarted.Eagerly, store[count])
    withContext(Dispatchers.Default) {
      repeat(8) { launch { repeat(100) { store.update(count) { it + 1 } } } }
    }
    assertEquals(800, state.first { it == 800 })
  }
}
