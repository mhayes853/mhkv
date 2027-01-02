package io.github.mhayes853.mhkv

import kotlin.concurrent.atomics.AtomicReference
import kotlin.concurrent.atomics.ExperimentalAtomicApi
import kotlin.concurrent.atomics.fetchAndUpdate
import kotlin.concurrent.atomics.update

/**
 * Carries messages between the processes that share multi-process stores, so that each one hears of
 * the others' writes, in place of the notifications of the operating system:
 *
 * ```kotlin
 * class SocketTransport(private val socket: Socket) : ChangeTransport {
 *   override fun send(message: ByteArray) = this.socket.write(message)
 *
 *   override fun receive(onMessage: (message: ByteArray) -> Unit): AutoCloseable {
 *     val reader = this.socket.addReader(onMessage)
 *     return AutoCloseable { this.socket.removeReader(reader) }
 *   }
 * }
 *
 * val store = MMKVStore.open(directory, Mode.MultiProcess) {
 *   externalChanges = ExternalChanges.transport(SocketTransport(socket))
 * }
 * ```
 *
 * The processes still have to share the store's files. A message only says that a store changed, and
 * holds no keys or values, so one that is lost, late, repeated, or out of order does no harm: every
 * read and write looks for changes anyway, and only listeners hear of a change later. What a message
 * is made of is private to the library.
 *
 * What a function of this throws is treated as [MMKVStore.subscribe] says of a listener, except that
 * an exception from [receive] is thrown to whoever adds the listener.
 */
public interface ChangeTransport {
  /**
   * Sends [message] to the other processes, which look for the change when it arrives. Sending it to
   * this one as well is harmless.
   *
   * It is called after each write, or after the last of those that come within a millisecond of each
   * other. It runs on the thread that wrote or on a background one, so it should return quickly, and
   * it must not write to the store.
   */
  public fun send(message: ByteArray)

  /**
   * Calls [onMessage], on any thread, with each message another process sends, until what this
   * returns is closed.
   *
   * Each store calls this when it gets its first listener, and closes the result when it has none or
   * is closed. Every store that uses the transport should be given every message, and tells which are
   * for it.
   */
  public fun receive(onMessage: (message: ByteArray) -> Unit): AutoCloseable
}

/**
 * Receives the messages of [transport] for as long as anything listens.
 *
 * It calls the transport while it holds no lock, since a transport may hold one of its own while it
 * delivers a message, which can add or close a listener.
 */
@OptIn(ExperimentalAtomicApi::class)
internal class ChangeReceiver(
  private val transport: ChangeTransport, private val onMessage: (ByteArray) -> Unit
) {
  private class State(val listeners: Int, val stop: AutoCloseable?)

  private val state = AtomicReference(State(0, null))

  /** Counts one more listener, which [removeListener] must be called for. */
  fun addListener() {
    val before = this.state.fetchAndUpdate { State(it.listeners + 1, it.stop) }
    if (before.listeners > 0) return
    try {
      // The listener being added keeps the count above zero, so nothing needs this any sooner.
      val stop = this.transport.receive(this.onMessage)
      this.state.update { State(it.listeners, stop) }
    } catch (error: Throwable) {
      this.removeListener()
      throw error
    }
  }

  fun removeListener() {
    val before = this.state.fetchAndUpdate {
      State(it.listeners - 1, if (it.listeners == 1) null else it.stop)
    }
    if (before.listeners == 1) before.stop?.let { reportingUncaught(it::close) }
  }
}
