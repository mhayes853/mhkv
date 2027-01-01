package io.github.mhayes853.mhkv

import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class KeyTest : StoreTest() {
  private val store = this.open()

  private data class UserId(val value: String)

  private val userIdConverter = Converter.string.map(::UserId, UserId::value)

  @Test
  fun aKeyWithoutADefaultReadsNullUntilItIsStored() {
    val name = Key.string("name")
    assertNull(this.store[name])
    this.store[name] = "blob"
    assertEquals("blob", this.store[name])
    assertEquals("blob", this.store.getString("name"))
  }

  @Test
  fun aKeyWithADefaultReadsItUntilItIsStored() {
    val volume = Key.double("volume", default = 0.5)
    assertEquals(0.5, this.store[volume])
    assertFalse(volume in this.store)
    this.store[volume] = 0.0
    assertEquals(0.0, this.store[volume])
    assertTrue(volume in this.store)
    assertTrue(this.store.remove(volume))
    assertEquals(0.5, this.store[volume])
  }

  @Test
  fun settingNullRemovesTheKey() {
    val name = Key.string("name")
    this.store[name] = "blob"
    assertTrue(this.store.set(name, null))
    assertFalse(name in this.store)
    // There is nothing left to remove, which is what was asked for.
    assertTrue(this.store.set(name, null))
    this.store.close()
    assertFalse(this.store.set(name, null))
  }

  @Test
  fun settingNullIsTurnedAwayByAReadOnlyStore() {
    val name = Key.string("name")
    this.open("settings").apply { set(name, "blob") }.close()
    val readOnly = this.open("settings") { isReadOnly = true }
    assertFalse(readOnly.set(name, null))
    assertEquals("blob", readOnly[name])
  }

  @Test
  fun everyTypeHasAKey() {
    fun <T : Any> check(optional: Key<T?>, defaulted: Key<T>, value: T) {
      this.store.clear()
      assertNull(this.store[optional])
      assertEquals(defaulted.default, this.store[defaulted])
      assertTrue(this.store.set(defaulted, value))
      assertEquals(value, this.store[optional])
      assertEquals(value, this.store[defaulted])
    }
    check(Key.boolean("k"), Key.boolean("k", false), true)
    check(Key.int("k"), Key.int("k", 1), -2)
    check(Key.uint("k"), Key.uint("k", 1u), UInt.MAX_VALUE)
    check(Key.long("k"), Key.long("k", 1), Long.MIN_VALUE)
    check(Key.ulong("k"), Key.ulong("k", 1u), ULong.MAX_VALUE)
    check(Key.float("k"), Key.float("k", 1f), 1.5f)
    check(Key.double("k"), Key.double("k", 1.0), 1.5)
    check(Key.string("k"), Key.string("k", "a"), "b")
    check(Key.strings("k"), Key.strings("k", listOf("a")), listOf("b", ""))
    check(Key.enum<Theme>("k"), Key.enum("k", Theme.Light), Theme.Dark)
    check(Key("k", this.userIdConverter), Key("k", this.userIdConverter, UserId("a")), UserId("b"))

    this.store.clear()
    this.store[Key.bytes("k")] = byteArrayOf(1, 2)
    assertContentEquals(byteArrayOf(1, 2), this.store[Key.bytes("k", byteArrayOf())])
  }

  @Test
  fun keysAreEqualByNameConverterAndDefault() {
    assertEquals(Key.int("a"), Key.int("a"))
    assertEquals(Key.int("a").hashCode(), Key.int("a").hashCode())
    assertEquals(Key.enum<Theme>("a"), Key.enum("a"))
    assertNotEquals<Key<*>>(Key.int("a"), Key.int("b"))
    assertNotEquals<Key<*>>(Key.int("a"), Key.long("a"))
    assertNotEquals<Key<*>>(Key.int("a"), Key.int("a", 0))
  }

  @Test
  fun anUnknownNameOfAnEnumReadsAsMissing() {
    this.store.set("theme", "Sepia")
    assertNull(this.store[Key.enum<Theme>("theme")])
    assertEquals(Theme.Light, this.store[Key.enum("theme", Theme.Light)])
  }

  @Test
  fun aNumberIsStoredAsADouble() {
    assertTrue(this.store.set("n", 42, Converter.intNumber))
    assertEquals(42.0, this.store.getDouble("n"))
    assertEquals(42, this.store.get("n", Converter.intNumber))
    assertEquals(42L, this.store.get("n", Converter.longNumber))

    for (number in listOf(1.5, 1e10, Double.NaN)) {
      this.store.set("n", number)
      assertNull(this.store.get("n", Converter.intNumber))
    }
    for (number in listOf(1.5, 9223372036854775808.0, Double.NaN, Double.NEGATIVE_INFINITY)) {
      this.store.set("n", number)
      assertNull(this.store.get("n", Converter.longNumber))
    }

    for (exact in listOf(1L shl 53, Long.MIN_VALUE, 1L shl 62)) {
      assertTrue(this.store.set("n", exact, Converter.longNumber))
      assertEquals(exact, this.store.get("n", Converter.longNumber))
    }
    for (inexact in listOf((1L shl 53) + 1, Long.MAX_VALUE)) {
      assertFalse(this.store.set("n", inexact, Converter.longNumber))
    }
  }

  @Test
  fun whatAConverterThrowsIsThrownByTheReadOrWrite() {
    val failing = object : Converter<String> {
      override fun read(reader: ValueReader): String = throw IllegalStateException("read")
      override fun write(writer: ValueWriter, value: String): Boolean =
        throw IllegalStateException("write")
    }
    val key = Key("key", failing, "default")
    assertEquals("read", assertFailsWith<IllegalStateException> { this.store[key] }.message)
    assertEquals("write", assertFailsWith<IllegalStateException> { this.store[key] = "a" }.message)
  }

  @Test
  fun aPropertyReadsAndWritesItsKey() {
    class Preferences(store: MMKVStore) {
      var name by store.property(Key.string("name"))
      var volume by store.property(Key.double("volume", 0.5))
    }

    val preferences = Preferences(this.store)
    assertNull(preferences.name)
    assertEquals(0.5, preferences.volume)
    preferences.name = "blob"
    preferences.volume = 1.0
    assertEquals("blob", this.store.getString("name"))
    assertEquals(1.0, preferences.volume)
    preferences.name = null
    assertFalse("name" in this.store)
  }

  @Test
  fun anUpdateStoresWhatItMakesOfTheValue() {
    val launches = Key.int("launches", 0)
    assertTrue(this.store.update(launches) { it + 1 })
    assertTrue(this.store.update(launches) { it + 1 })
    assertEquals(2, this.store[launches])

    assertFailsWith<IllegalStateException> { this.store.update(launches) { error("no") } }
    assertEquals(2, this.store[launches])

    this.store.close()
    var ran = false
    assertFalse(this.store.update(launches) { ran = true; it })
    assertFalse(ran)
  }
}
