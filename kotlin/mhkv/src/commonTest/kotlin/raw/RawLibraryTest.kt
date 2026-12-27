package io.github.mhayes853.mhkv.raw

import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What the platforms do with arrays and callbacks, and the functions nothing else here calls. */
class RawLibraryTest {
  private val store = openTemporary()
  private val key = "key".toCString()

  @AfterTest
  fun closeStore() {
    raw.mhkv_store_close(this.store)
    raw.mhkv_store_destroy(this.store)
  }

  private fun openTemporary(): Long {
    val configuration = raw.mhkv_configuration_create_temporary()
    val outStore = LongArray(1)
    assertEquals(MHKV_OK, raw.mhkv_store_open(configuration, outStore))
    raw.mhkv_configuration_destroy(configuration)
    return outStore[0]
  }

  @Test
  fun aBufferTooSmallForAStringReportsItsLengthAndIsLeftAlone() {
    assertTrue(raw.mhkv_store_set_string(this.store, this.key, "blob".toCString(), MHKV_EXPIRY_DEFAULT))
    val outLength = LongArray(1)

    // There is no room for the terminator.
    val short = ByteArray(4)
    assertTrue(raw.mhkv_store_get_string(this.store, this.key, short, outLength))
    assertEquals(4, outLength[0])
    assertContentEquals(ByteArray(4), short)

    assertTrue(raw.mhkv_store_get_string(this.store, this.key, null, outLength))
    assertEquals(4, outLength[0])

    val enough = ByteArray(5)
    assertTrue(raw.mhkv_store_get_string(this.store, this.key, enough, outLength))
    assertEquals("blob", enough.decodeToString(0, 4))
  }

  @Test
  fun aValueLargerThanTheFirstBufferIsReadAgain() {
    for (size in listOf(0, 1, 255, 256, 257, 1024, 1025, 100_000)) {
      val bytes = ByteArray(size) { it.toByte() }
      assertTrue(raw.mhkv_store_set_bytes(this.store, this.key, bytes, MHKV_EXPIRY_DEFAULT))
      val read = readBytes { buffer, outSize ->
        raw.mhkv_store_get_bytes(this.store, this.key, buffer, outSize)
      }
      assertContentEquals(bytes, read, "$size bytes")
    }
  }

  @Test
  fun aValueThatGrowsBetweenTwoReadsIsReadUntilItFits() {
    val sizes = ArrayDeque(listOf(300L, 500L, 400L))
    val read = readBytes { _, outSize ->
      outSize[0] = sizes.removeFirst()
      true
    }
    assertEquals(400, read?.size)
    assertNull(readBytes { _, _ -> false })
  }

  @Test
  fun aPackedListHoldsEveryString() {
    val strings = listOf("a", "", "ç", "日本語")
    assertEquals(strings, strings.toPackedList().unpackStrings())
    assertEquals(emptyList(), emptyList<String>().toPackedList().unpackStrings())
  }

  @Test
  fun aConfigurationIsChangedByItsSetters() {
    val configuration = raw.mhkv_configuration_create("/first".toCString(), MHKV_MODE_SINGLE_PROCESS)
    raw.mhkv_configuration_set_directory(configuration, "/second".toCString())
    raw.mhkv_configuration_set_mode(configuration, MHKV_MODE_MULTI_PROCESS)
    val directory = readBytes { buffer, outLength ->
      raw.mhkv_configuration_directory(configuration, buffer, outLength)
      true
    }
    assertEquals("/second", directory?.decodeToString())
    raw.mhkv_configuration_destroy(configuration)
  }

  @Test
  fun aBatchIsLentToItsCallback() {
    val candidates = mutableListOf<Boolean>()
    val keys = mutableListOf<List<String>>()
    val subscription = raw.mhkv_store_subscribe(this.store) { batch, kind, reason, isExternal, packed ->
      assertEquals(MHKV_CHANGE_LOCAL_KEYS, kind)
      assertEquals(MHKV_WHOLE_STORE_REASON_NONE, reason)
      assertFalse(isExternal)
      keys += packed.unpackStrings()
      candidates += raw.mhkv_change_batch_has_change_candidate(batch, "a.b".toCString())
      candidates += raw.mhkv_change_batch_has_change_candidate(batch, "a".toCString())
      candidates += raw.mhkv_change_batch_has_change_candidates_under(batch, "a".toCString(), null)
      candidates += raw.mhkv_change_batch_has_change_candidates_under(batch, "a".toCString(), "/".toCString())
    }
    raw.mhkv_store_set_bool(this.store, "a.b".toCString(), true, MHKV_EXPIRY_DEFAULT)
    raw.mhkv_subscription_cancel(subscription)
    raw.mhkv_store_set_bool(this.store, "a.b".toCString(), false, MHKV_EXPIRY_DEFAULT)

    assertEquals(listOf(listOf("a.b")), keys)
    assertEquals(listOf(true, false, true, false), candidates)
  }

  @Test
  fun everyStatusHasAMessage() {
    val messages = (MHKV_OK..MHKV_SYNC_FAILED).map(raw::mhkv_status_message)
    assertTrue(messages.all { it.isNotEmpty() })
    assertNotEquals(messages.first(), messages.last())
  }
}
