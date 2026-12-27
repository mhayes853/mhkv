import { KeyCodingError } from '../coding.js';
import { KEY_READ, type KeyResult, type MMKVKey } from '../keys.js';
import type { KeyValue } from '../snapshot.js';
import type { LockResult, MMKVStore } from '../store.js';
import type { ChangeBatch } from './batch.js';
import { createSubscriptionAsyncIterable, type ChangesOptions, type Subscription } from './subscription.js';

export function readResult<K extends MMKVKey<any>>(store: MMKVStore, key: K): KeyResult<KeyValue<K>> {
  try {
    return { ok: true, value: key[KEY_READ](store) };
  } catch (error) {
    if (!(error instanceof KeyCodingError)) throw error;
    return { ok: false, error };
  }
}

/** Remember only that a read is due. A slow consumer reads the latest state when it asks. */
export function latestValues<T>(
  store: MMKVStore,
  subscribe: (listener: (batch: ChangeBatch) => void) => Subscription,
  read: () => LockResult<T>,
  options?: ChangesOptions,
): AsyncIterable<T> {
  return createSubscriptionAsyncIterable<T>(
    store,
    subscribe,
    () => {
      let dirty = true;
      return {
        onEvent(batch, finish) {
          if (batch.reason === 'closed') finish();
          else dirty = true;
        },
        takePending() {
          if (!dirty || store.isClosed || store.isSuspended) return { has: false };
          dirty = false;
          const result = read();
          return result.locked ? { has: true, value: result.value } : { has: false };
        },
        clearPending() {
          dirty = false;
        },
      };
    },
    options,
  );
}
