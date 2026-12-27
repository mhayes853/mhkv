package io.github.mhayes853.mhkv.coroutines

import io.github.mhayes853.mhkv.ChangeBatch
import io.github.mhayes853.mhkv.Key
import io.github.mhayes853.mhkv.MMKVStore
import io.github.mhayes853.mhkv.Subscription
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.buffer
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flow

/**
 * The changes to the store, as [MMKVStore.subscribe] reports them, from when the flow is collected.
 *
 * The flow completes once the store is closed, and at once if it already is. A collector that falls
 * behind misses nothing, because the batches it has yet to receive are kept in a buffer of any size.
 * An operator such as `buffer` or `conflate`, applied directly to the flow, replaces that buffer.
 */
public fun MMKVStore.changes(): Flow<ChangeBatch> {
  val store = this
  return callbackFlow {
    val subscription = store.subscribe { batch ->
      this.trySend(batch)
      if (batch.closesTheStore) this.close()
    }
    // A store that was closed before that tells a listener nothing.
    if (store.isClosed) this.close()
    this.awaitClose { subscription.cancel() }
  }.buffer(Channel.UNLIMITED)
}

/**
 * The value of [key]: the one it has when the flow is collected, and then the one it has after each
 * change.
 *
 * ```kotlin
 * val theme: StateFlow<Theme> = store.values(Keys.theme)
 *   .stateIn(viewModelScope, SharingStarted.WhileSubscribed(), store[Keys.theme])
 * ```
 *
 * A collector that falls behind receives the latest value, without the ones in between. The same
 * value can be emitted twice, which `distinctUntilChanged` prevents. Nothing is emitted while the
 * store is suspended, and the flow completes once the store is closed.
 *
 * The value is read in the context the flow is collected in, or that of `flowOn`. The flow fails with
 * what the key's converter throws.
 */
public fun <T> MMKVStore.values(key: Key<T>): Flow<T> =
  this.reading({ this.subscribe(key, onChange = it) }) { it[key] }

/**
 * What [read] makes of the store when the flow is collected, and then after each change to [key] or
 * any of [others]:
 *
 * ```kotlin
 * store.values(Keys.width, Keys.height) { Size(it[Keys.width], it[Keys.height]) }
 * ```
 *
 * [read] runs as the block of [MMKVStore.withExclusiveLock] does, so it sees no change that is half
 * made. The flow is otherwise the same as that of one key.
 */
public fun <R> MMKVStore.values(
  key: Key<*>, vararg others: Key<*>, read: (MMKVStore) -> R
): Flow<R> = this.reading({ this.subscribe(key, *others, onChange = it) }, read)

private fun <R> MMKVStore.reading(
  subscribe: (onChange: (ChangeBatch) -> Unit) -> Subscription, read: (MMKVStore) -> R
): Flow<R> {
  val store = this
  return flow {
    // Holds only whether there is something to read, so the value that is read is always the latest.
    val changed = Channel<Unit>(Channel.CONFLATED)
    changed.trySend(Unit)
    val subscription = subscribe { batch ->
      changed.trySend(Unit)
      if (batch.closesTheStore) changed.close()
    }
    try {
      if (store.isClosed) changed.close()
      for (change in changed) {
        // The lock is not taken while the store is suspended or closed, when every key reads as
        // missing. Resuming the store is a change.
        val current = store.withExclusiveLockOrNull { Current(read(store)) } ?: continue
        this.emit(current.value)
      }
    } finally {
      subscription.cancel()
    }
  }
}

/** Tells a value that is `null` apart from there being none. */
private class Current<R>(val value: R)

private val ChangeBatch.closesTheStore: Boolean
  get() = this is ChangeBatch.WholeStore && this.reason == ChangeBatch.WholeStore.Reason.Closed
