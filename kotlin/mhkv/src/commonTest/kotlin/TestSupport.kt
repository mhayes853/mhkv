package io.github.mhayes853.mhkv

import kotlin.test.AfterTest
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** Runs [body] on [count] new threads at once, and returns once each is done. Rethrows what one throws. */
internal expect fun runOnThreads(count: Int, body: (index: Int) -> Unit)

/** Runs [body], and returns the exceptions of this thread that reached the platform's handler. */
internal expect fun collectingUncaught(body: () -> Unit): List<Throwable>

internal expect fun environmentVariable(name: String): String?

internal expect fun collectGarbage()

/** Which of the backends this is, in the names of the stores that Swift reads. */
internal expect val platformName: String

/** Closes the stores a test opens. */
abstract class StoreTest {
  private val opened = mutableListOf<MMKVStore>()

  internal val directory = MMKVDirectory.temporary()
  internal val backups = MMKVDirectory.temporary()

  @AfterTest
  fun closeStores() {
    for (store in this.opened) {
      store.resume()
      store.close()
    }
  }

  internal fun open(
    id: String = MMKVStore.DEFAULT_ID,
    mode: Mode = Mode.SingleProcess,
    directory: MMKVDirectory = this.directory,
    configure: MMKVConfiguration.Builder.() -> Unit = {}
  ): MMKVStore {
    val store = MMKVStore.open(directory, mode) {
      this.id = id
      configure()
    }
    this.opened += store
    return store
  }

  /** The path of a file, which no directory can be at. */
  internal fun pathOfAFile(): MMKVDirectory {
    val directory = MMKVDirectory.temporary()
    MMKVStore.open(directory, Mode.SingleProcess) { id = "file" }.close()
    return MMKVDirectory("${directory.path}/file")
  }
}

internal fun assertFailsWithStatus(status: MMKVException.Status, body: () -> Unit) {
  assertEquals(status, assertFailsWith<MMKVException> { body() }.status)
}

internal enum class Theme { Light, Dark }
