package io.github.mhayes853.mhkv

import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LogTest : StoreTest() {
  private val level = MMKVLog.minimumLevel

  @AfterTest
  fun restoreLog() {
    MMKVLog.minimumLevel = this.level
    MMKVLog.handler = null
  }

  /** A string of one character is too short to be read as a double, which is logged as an error. */
  private fun logAnError() {
    val store = this.open()
    store.set("text", "1")
    assertNull(store.getDouble("text"))
  }

  @Test
  fun theLevelIsKept() {
    for (level in MMKVLog.Level.entries + null) {
      MMKVLog.minimumLevel = level
      assertEquals(level, MMKVLog.minimumLevel)
    }
  }

  @Test
  fun aHandlerIsGivenMessages() {
    val messages = mutableListOf<MMKVLog.Message>()
    MMKVLog.handler = { messages += it }
    this.logAnError()
    val message = messages.first { it.level == MMKVLog.Level.Error }
    assertTrue(message.text.isNotEmpty())
    assertTrue(message.file.isNotEmpty())
    assertTrue(message.function.isNotEmpty())
    assertTrue(message.line > 0)

    messages.clear()
    MMKVLog.minimumLevel = null
    this.logAnError()
    assertTrue(messages.isEmpty())
  }

  @Test
  fun whatAHandlerThrowsDoesNotReachTheStore() {
    MMKVLog.handler = { error("handler") }
    val errors = collectingUncaught { this.logAnError() }
    assertTrue(errors.isNotEmpty())
    assertFalse(errors.any { it.message != "handler" })
  }
}
