package io.github.mhayes853.mhkv

import kotlin.math.PI
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ValueTest : StoreTest() {
  private val store = this.open()

  @Test
  fun everyTypeReadsBackWhatWasStored() {
    for (value in listOf(true, false)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getBoolean("key"))
    }
    for (value in listOf(Int.MIN_VALUE, -1, 0, 1, Int.MAX_VALUE)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getInt("key"))
    }
    for (value in listOf(0u, 1u, UInt.MAX_VALUE)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getUInt("key"))
    }
    for (value in listOf(Long.MIN_VALUE, -1L, 0L, 1L, Long.MAX_VALUE)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getLong("key"))
    }
    for (value in listOf(0uL, 1uL, ULong.MAX_VALUE)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getULong("key"))
    }
    for (value in listOf(0f, -1.5f, Float.MAX_VALUE, Float.NaN, Float.NEGATIVE_INFINITY)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getFloat("key"))
    }
    for (value in listOf(0.0, -PI, Double.MIN_VALUE, Double.NaN, Double.POSITIVE_INFINITY)) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getDouble("key"))
    }
    for (value in listOf("", "blob", "blob ✓ 日本語 🫧", "a\u0000b", "x".repeat(100_000))) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getString("key"))
    }
    for (value in listOf(byteArrayOf(), byteArrayOf(0, 1, 2, -2, -1), ByteArray(100_000) { it.toByte() })) {
      assertTrue(this.store.set("key", value))
      assertContentEquals(value, this.store.getBytes("key"))
    }
    for (value in listOf(emptyList(), listOf(""), listOf("a", "", "ç"))) {
      assertTrue(this.store.set("key", value))
      assertEquals(value, this.store.getStrings("key"))
    }
  }

  @Test
  fun aMissingKeyIsNotAStoredZeroOrEmptyValue() {
    assertNull(this.store.getBoolean("key"))
    assertNull(this.store.getInt("key"))
    assertNull(this.store.getUInt("key"))
    assertNull(this.store.getLong("key"))
    assertNull(this.store.getULong("key"))
    assertNull(this.store.getFloat("key"))
    assertNull(this.store.getDouble("key"))
    assertNull(this.store.getString("key"))
    assertNull(this.store.getBytes("key"))
    assertNull(this.store.getStrings("key"))
    assertNull(this.store.valueSize("key"))

    this.store.set("key", 0)
    assertEquals(0, this.store.getInt("key"))
    this.store.set("key", "")
    assertEquals("", this.store.getString("key"))
    assertEquals(0, this.store.valueSize("key"))
  }

  @Test
  fun aWriteThatIsTurnedAwayReturnsFalse() {
    val limited = this.open("limited") { itemSizeLimit = 100 }
    assertTrue(limited.set("key", "short"))
    assertFalse(limited.set("key", "x".repeat(200)))
    assertEquals("short", limited.getString("key"))
    assertFalse(limited.set("", "value"))

    limited.close()
    val readOnly = this.open("limited") { isReadOnly = true }
    assertFalse(readOnly.set("key", "other"))
    assertFalse(readOnly.remove("key"))
    assertEquals("short", readOnly.getString("key"))
  }

  @Test
  fun aKeyThatTheLibraryCannotTakeIsRefused() {
    assertFailsWith<IllegalArgumentException> { this.store.set("a\u0000b", 1) }
    assertFailsWith<IllegalArgumentException> { this.store.getInt("a\u0000b") }
    assertFailsWith<IllegalArgumentException> { this.store.set("key", listOf("a\u0000b")) }
    assertEquals(0, this.store.count)
  }

  @Test
  fun keysAreCountedListedAndRemoved() {
    for (key in listOf("theme", "settings", "settings.theme", "settings.size", "settingsTheme", "日本語")) {
      assertTrue(this.store.set(key, 1))
    }
    assertEquals(6, this.store.count)
    assertTrue("日本語" in this.store)
    assertFalse("missing" in this.store)
    assertEquals(
      setOf("settings", "settings.theme", "settings.size"), this.store.keysUnder("settings")
    )
    assertEquals(
      setOf("settings", "settingsTheme"), this.store.keysUnder("settings", separator = "T")
    )
    assertEquals(6, this.store.keysUnder("").size)

    assertTrue(this.store.remove("theme"))
    assertFalse(this.store.remove("theme"))
    this.store.removeUnder("settings")
    assertEquals(setOf("settingsTheme", "日本語"), this.store.keys())
    this.store.removeAll(listOf("日本語", "missing"))
    assertEquals(setOf("settingsTheme"), this.store.keys())
    this.store.clear()
    assertEquals(emptySet(), this.store.keys())
  }

  @Test
  fun clearingCanKeepTheSizeOfTheFile() {
    this.store.set("key", ByteArray(1_000_000))
    val size = this.store.byteSize
    this.store.clear(keepCapacity = true)
    assertEquals(size, this.store.byteSize)
    this.store.clear()
    assertTrue(this.store.byteSize < size)
  }

  @Test
  fun everyValueOfAnotherStoreIsImported() {
    val source = this.open("source")
    source.set("name", "blob")
    source.set("count", 2)
    this.store.set("count", 1)
    this.store.set("other", 3)
    assertEquals(2, this.store.importAll(source))
    assertEquals("blob", this.store.getString("name"))
    assertEquals(2, this.store.getInt("count"))
    assertEquals(3, this.store.getInt("other"))
  }
}
