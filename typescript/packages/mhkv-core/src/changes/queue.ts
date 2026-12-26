import type { MHKVRaw } from '../raw.js';
import {
  changeToRaw,
  createChangeBatch,
  type BatchStoreAccess,
  type Change,
  type ChangeBatch,
  type WholeStoreReason,
} from './batch.js';
import { createSubscriptionAsyncIterable, type ChangesOptions, type Subscription } from './subscription.js';

/**
 * Changes waiting to be delivered, merged as Swift's `ChangeQueue` merges them, so that at most one
 * batch of each kind waits. The batches keep the order in which the first of each was added.
 */
class ChangeQueue {
  /** The waiting batches, in order: the two kinds that name keys, or a whole-store reason. */
  #batches: ('local-keys' | 'external-keys' | WholeStoreReason)[] = [];
  readonly #keys = { 'local-keys': new Set<string>(), 'external-keys': new Set<string>() };

  add(change: Change): void {
    if (change.kind === 'whole-store') {
      if (this.#batches.includes(change.reason)) return;
      // Any key may have changed, which already covers the external keys that wait.
      this.#batches = this.#batches.filter((batch) => batch !== 'external-keys');
      this.#keys['external-keys'].clear();
      this.#batches.push(change.reason);
      return;
    }
    if (change.kind === 'external-keys' && this.#hasWholeStore) return;
    const waiting = this.#keys[change.kind];
    if (waiting.size === 0 && change.keys.length > 0) this.#batches.push(change.kind);
    for (const key of change.keys) waiting.add(key);
  }

  /** Removes and returns the batch that has waited longest. */
  removeFirst(): Change | undefined {
    const first = this.#batches.shift();
    if (first === undefined) return undefined;
    if (first !== 'local-keys' && first !== 'external-keys') {
      return { kind: 'whole-store', reason: first };
    }
    const keys = [...this.#keys[first]];
    this.#keys[first].clear();
    return { kind: first, keys };
  }

  clear(): void {
    this.#batches = [];
    this.#keys['local-keys'].clear();
    this.#keys['external-keys'].clear();
  }

  get #hasWholeStore(): boolean {
    return this.#batches.some((batch) => batch !== 'local-keys' && batch !== 'external-keys');
  }
}

/**
 * `AsyncIterable<ChangeBatch>` that misses no key under backpressure: batches that wait are merged
 * by kind, as `ChangeQueue` describes.
 */
export function createChangesAsyncIterable(
  raw: MHKVRaw,
  store: BatchStoreAccess & { readonly isClosed: boolean },
  subscribe: (listener: (batch: ChangeBatch) => void) => Subscription,
  options?: ChangesOptions,
): AsyncIterable<ChangeBatch> {
  return createSubscriptionAsyncIterable<ChangeBatch>(
    store,
    subscribe,
    () => {
      const queue = new ChangeQueue();
      return {
        onEvent(batch, finish) {
          queue.add(batch);
          // Not `store.isClosed`: a batch from another thread can arrive after the store closed
          // and before the batch that says so, which is always the last.
          if (batch.reason === 'closed') finish();
        },
        takePending() {
          const change = queue.removeFirst();
          return change === undefined
            ? { has: false }
            : { has: true, value: createChangeBatch(raw, store, changeToRaw(change)) };
        },
        clearPending() {
          queue.clear();
        },
      };
    },
    options,
  );
}
