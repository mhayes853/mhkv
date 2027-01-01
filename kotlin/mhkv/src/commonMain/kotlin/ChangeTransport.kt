package io.github.mhayes853.mhkv

import kotlin.concurrent.atomics.AtomicReference
import kotlin.concurrent.atomics.ExperimentalAtomicApi
import kotlin.concurrent.atomics.fetchAndUpdate
import kotlin.concurrent.atomics.updateAndFetch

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
  private class Listening(val count: Int, val reception: Reception)

  /** Receiving from the transport once, which can be told to end before it has begun. */
  private class Reception {
    private val stop = AtomicReference<AutoCloseable?>(null)

    fun start(transport: ChangeTransport, onMessage: (ByteArray) -> Unit) {
      val stop = transport.receive(onMessage)
      if (!this.stop.compareAndSet(null, stop)) reportingUncaught(stop::close)
    }

    fun end() {
      this.stop.exchange(ENDED)?.let { reportingUncaught(it::close) }
    }
  }

  private val listening = AtomicReference<Listening?>(null)

  /** Counts one more listener, which [removeListener] must be called for. */
  fun addListener() {
    val now = this.listening.updateAndFetch {
      if (it == null) Listening(1, Reception()) else Listening(it.count + 1, it.reception)
    }
    if (now!!.count > 1) return
    try {
      now.reception.start(this.transport, this.onMessage)
    } catch (error: Throwable) {
      this.removeListener()
      throw error
    }
  }

  fun removeListener() {
    val before = this.listening.fetchAndUpdate {
      if (it!!.count == 1) null else Listening(it.count - 1, it.reception)
    }
    if (before!!.count == 1) before.reception.end()
  }

  private companion object {
    val ENDED = AutoCloseable {}
  }
}
