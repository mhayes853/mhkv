package io.github.mhayes853.mhkv

import kotlin.math.PI
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Stores that Swift and Kotlin read from each other.
 *
 * `BindingInteropTests.swift` describes the values, and the two environment variables. These tests do
 * nothing unless `MHKV_INTEROP_DIRECTORY` is set.
 */
class InteropTest : StoreTest() {
  private val interopDirectory =
    environmentVariable("MHKV_INTEROP_DIRECTORY")?.takeIf { it.isNotEmpty() }?.let(::MMKVDirectory)

  private fun forEachStore(id: String, body: (MMKVStore) -> Unit) {
    val directory = this.interopDirectory ?: return
    body(this.open(id, directory = directory))
    body(this.open("$id-encrypted", directory = directory) {
      encryption = Encryption.aes256("interop-secret")
    })
  }

  @Test
  fun readsTheStoreSwiftWrote() = this.forEachStore("written-by-swift") { store ->
    assertEquals(true, store.getBoolean("bool"))
    assertEquals(Int.MIN_VALUE, store.getInt("int32"))
    assertEquals(UInt.MAX_VALUE, store.getUInt("uint32"))
    assertEquals(Long.MIN_VALUE, store.getLong("int64"))
    assertEquals(ULong.MAX_VALUE, store.getULong("uint64"))
    assertEquals(1.5f, store.getFloat("float"))
    assertEquals(PI, store.getDouble("double"))
    assertEquals("blob ✓ 日本語", store.getString("string"))
    assertEquals("", store.getString("empty"))
    assertContentEquals(byteArrayOf(0, 1, 2, -2, -1), store.getBytes("bytes"))
    assertEquals(listOf("a", "", "ç"), store.getStrings("strings"))
    assertEquals(42, store.get("number", Converter.intNumber))
    assertEquals(12, store.count)
  }

  @Test
  fun writesAStoreForSwiftToRead() = this.forEachStore("written-by-kotlin-$platformName") { store ->
    store.clear()
    assertTrue(store.set("bool", true))
    assertTrue(store.set("int32", Int.MIN_VALUE))
    assertTrue(store.set("uint32", UInt.MAX_VALUE))
    assertTrue(store.set("int64", Long.MIN_VALUE))
    assertTrue(store.set("uint64", ULong.MAX_VALUE))
    assertTrue(store.set("float", 1.5f))
    assertTrue(store.set("double", PI))
    assertTrue(store.set("string", "blob ✓ 日本語"))
    assertTrue(store.set("empty", ""))
    assertTrue(store.set("bytes", byteArrayOf(0, 1, 2, -2, -1)))
    assertTrue(store.set("strings", listOf("a", "", "ç")))
    assertTrue(store.set("number", 42, Converter.intNumber))
    assertEquals(12, store.count)
  }
}
