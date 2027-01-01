package io.github.mhayes853.mhkv.serialization

import io.github.mhayes853.mhkv.Key
import io.github.mhayes853.mhkv.MMKVStore
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.cbor.Cbor
import kotlinx.serialization.json.Json

@OptIn(ExperimentalSerializationApi::class)
class SerializationTest {
  @Serializable
  data class Profile(val name: String, val visits: Int = 0)

  private val store = MMKVStore.openTemporary()

  @AfterTest
  fun closeStore() = this.store.close()

  @Test
  fun aValueIsStoredAsAString() {
    val key = Key.serializable<Profile>("profile", Json)
    assertNull(this.store[key])
    assertTrue(this.store.set(key, Profile("blob ✓", visits = 2)))
    assertEquals("""{"name":"blob ✓","visits":2}""", this.store.getString("profile"))
    assertEquals(Profile("blob ✓", visits = 2), this.store[key])
    this.store[key] = null
    assertNull(this.store[key])
  }

  @Test
  fun aValueIsStoredAsBytes() {
    val key = Key.serializable("profile", Cbor, default = Profile("nobody"))
    assertEquals(Profile("nobody"), this.store[key])
    assertTrue(this.store.update(key) { it.copy(visits = it.visits + 1) })
    assertEquals(Profile("nobody", visits = 1), this.store[key])
    assertEquals(this.store[key], this.store.get("profile", Cbor.converter<Profile>()))
  }

  @Test
  fun aTypeWithParametersIsStored() {
    val key = Key.serializable("profiles", Json, default = mapOf<String, List<Profile>>())
    val value = mapOf("a" to listOf(Profile("blob")), "b" to emptyList())
    assertTrue(this.store.set(key, value))
    assertEquals(value, this.store[key])
  }

  @Test
  fun aValueThatCannotBeDecodedThrowsInPlaceOfTheDefault() {
    this.store.set("profile", "{")
    assertFailsWith<SerializationException> {
      this.store[Key.serializable("profile", Json, default = Profile("nobody"))]
    }
  }

  @Test
  fun convertersAreEqualByFormatAndSerializer() {
    assertEquals(Json.converter<Profile>(), Json.converter<Profile>())
    assertEquals(Key.serializable<Profile>("a", Json), Key.serializable<Profile>("a", Json))
    assertNotEquals<Any>(Json.converter<Profile>(), Cbor.converter<Profile>())
    assertNotEquals<Any>(Json.converter<Profile>(), Json.converter<String>())
  }
}
