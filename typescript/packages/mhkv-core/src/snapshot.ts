import type { ChangeBatch } from './changes/batch.js';
import type { Subscription } from './changes/subscription.js';
import { keyNamesOf, type MMKVKey } from './keys.js';
import type { LockResult, MMKVStore } from './store.js';

/** Names in the returned object and the keys to read for them. */
export type SnapshotKeys = Readonly<Record<string, MMKVKey<any>>>;

/** A missing value is undefined unless the key supplies a default. */
export type KeyValue<K> = K extends MMKVKey<infer T, infer D> ? (D extends true ? T : T | undefined) : never;

/** The values of all selected keys at one point in time. */
export type CoreSnapshot<K extends SnapshotKeys> = { readonly [P in keyof K]: KeyValue<K[P]> };

/** Let an adapter decide how to represent a read error for each key inside the same lock. */
export function readSnapshot<T>(
  store: MMKVStore,
  keys: SnapshotKeys,
  read: (key: MMKVKey<any>) => T,
): LockResult<Record<string, T>> {
  return store.withExclusiveLock(() =>
    Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, read(key)])),
  );
}

/** Observe the physical names of a selection, including fields stored under multiple names. */
export function subscribeSnapshot(
  store: MMKVStore,
  keys: SnapshotKeys,
  listener: (batch: ChangeBatch) => void,
): Subscription {
  const names = new Set(Object.values(keys).flatMap(keyNamesOf));
  return store.subscribe((batch) => {
    if (batch.kind === 'whole-store' || batch.keys.some((name) => names.has(name))) listener(batch);
  });
}
