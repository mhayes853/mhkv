package io.github.mhayes853.mhkv

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds

/** Keeps what it is given to send, and counts who receives. */
private class RecordingTransport(
  private val onSend: () -> Unit = {}, private val onReceive: () -> Unit = {}
) : ChangeTransport {
  val sent = mutableListOf<ByteArray>()
  val receivers = mutableListOf<(ByteArray) -> Unit>()

  override fun send(message: ByteArray) {
    this.sent += message
    this.onSend()
  }

  override fun receive(onMessage: (message: ByteArray) -> Unit): AutoCloseable {
    this.onReceive()
    this.receivers += onMessage
    return AutoCloseable { this.receivers -= onMessage }
  }
}

class ChangeTransportTest : StoreTest() {
  private fun openWith(
    transport: ChangeTransport, mode: Mode = Mode.MultiProcess, id: String = MMKVStore.DEFAULT_ID
  ): MMKVStore = this.open(id, mode) { externalChanges = ExternalChanges.transport(transport) }

  @Test
  fun aWriteIsSentAndAMessageCanBeReceived() {
    val transport = RecordingTransport()
    val store = this.openWith(transport)
    val batches = mutableListOf<ChangeBatch>()
    store.subscribe { batches += it }
    assertTrue(store.set("key", 1))
    // Sends a message that is held back to be shared with the next write.
    store.sync()

    val message = transport.sent.last()
    assertTrue(message.isNotEmpty())
    for (received in listOf(message, ByteArray(0), byteArrayOf(-1))) {
      transport.receivers.single()(received)
    }
    // There is nothing to find that this process did not write.
    assertEquals(listOf(setOf("key")), batches.map { it.keys })
  }

  @Test
  fun aStoreReceivesWhileItHasAListenerAndIsOpen() {
    val transport = RecordingTransport()
    val store = this.openWith(transport)
    assertEquals(0, transport.receivers.size)
    val first = store.subscribe { }
    val second = store.subscribe("key") { }
    assertEquals(1, transport.receivers.size)
    first.close()
    first.close()
    assertEquals(1, transport.receivers.size)
    second.close()
    assertEquals(0, transport.receivers.size)

    val last = store.subscribe { }
    assertEquals(1, transport.receivers.size)
    store.close()
    assertEquals(0, transport.receivers.size)
    last.close()
    store.subscribe { }.close()
    assertEquals(0, transport.receivers.size)
  }

  @Test
  fun aSingleProcessStoreHasNobodyToHearFrom() {
    val transport = RecordingTransport()
    val store = this.openWith(transport, Mode.SingleProcess)
    store.subscribe { }
    assertTrue(store.set("key", 1))
    store.sync()
    assertEquals(0, transport.receivers.size)
    assertEquals(0, transport.sent.size)
  }

  @Test
  fun aTransportThatFailsToSendDoesNotFailTheWrite() {
    val store = this.openWith(RecordingTransport(onSend = { error("offline") }))
    val errors = collectingUncaught {
      assertTrue(store.set("key", 1))
      store.sync()
    }
    assertEquals(setOf("offline"), errors.map { it.message }.toSet())
    assertEquals(1, store.getInt("key"))
  }

  @Test
  fun aTransportThatFailsToReceiveFailsTheListener() {
    var isOffline = true
    val transport = RecordingTransport(onReceive = { if (isOffline) error("offline") })
    val store = this.openWith(transport)
    val batches = mutableListOf<ChangeBatch>()
    assertFailsWith<IllegalStateException> { store.subscribe { batches += it } }
    store.set("key", 1)
    assertTrue(batches.isEmpty())

    isOffline = false
    store.subscribe { batches += it }.close()
    assertEquals(0, transport.receivers.size)
  }

  @Test
  fun aListenerThatCannotBeAddedDoesNotReceive() {
    val transport = RecordingTransport()
    val store = this.openWith(transport)
    assertFailsWith<IllegalArgumentException> { store.subscribe("\u0000") { } }
    assertEquals(0, transport.receivers.size)
  }

  @Test
  fun aTransportCanPollAsWell() {
    val transport = RecordingTransport()
    val polling = ExternalChanges.transport(transport, pollingEvery = 1.seconds)
    assertEquals(polling, ExternalChanges.transport(transport, pollingEvery = 1.seconds))
    assertNotEquals(polling, ExternalChanges.transport(transport))
    this.open("polling", Mode.MultiProcess) { externalChanges = polling }.subscribe { }
    for (interval in listOf(0.seconds, (-1).seconds)) {
      assertFailsWithStatus(MMKVException.Status.InvalidArgument) {
        this.open("invalid", Mode.MultiProcess) {
          externalChanges = ExternalChanges.transport(transport, interval)
        }
      }
    }
  }

  @Test
  fun aReceptionThatEndsBeforeItBeginsIsStopped() {
    lateinit var receiver: ChangeReceiver
    val transport = RecordingTransport(onReceive = { receiver.removeListener() })
    receiver = ChangeReceiver(transport) { }
    receiver.addListener()
    assertEquals(0, transport.receivers.size)
  }

  @Test
  fun threadsAddAndRemoveListenersWhileAStoreReceives() {
    val store = this.openWith(
      object : ChangeTransport {
        override fun send(message: ByteArray) = Unit
        override fun receive(onMessage: (message: ByteArray) -> Unit): AutoCloseable {
          onMessage(ByteArray(0))
          return AutoCloseable { }
        }
      }
    )
    runOnThreads(8) { thread ->
      repeat(200) { index ->
        store.subscribe { it.store.getInt("key") }.close()
        if (thread == 0) store.set("key", index)
        if (thread == 7 && index == 150) store.close()
      }
    }
    assertTrue(store.isClosed)
  }
}
