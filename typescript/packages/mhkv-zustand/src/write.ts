import type { MMKVKey, MMKVStore, SnapshotKeys } from 'mhkv-core';
import { keyNamesOf, prepareWrite } from 'mhkv-core/keys';

/** A physical key must have a single owner, including fields of a group. */
export function checkSelection(keys: SnapshotKeys): void {
  const names = new Set<string>();
  for (const key of Object.values(keys)) {
    for (const name of keyNamesOf(key)) {
      if (names.has(name)) throw new TypeError(`Overlapping MMKV key ${JSON.stringify(name)}`);
      names.add(name);
    }
  }
}

function prepare(key: MMKVKey<any>, value: unknown) {
  if (value !== undefined) return prepareWrite(key, value);
  return (store: MMKVStore) => {
    // Removing an absent key succeeds. A fields key may have several entries.
    if (!store.contains(key)) return true;
    store.remove(key);
    return !store.contains(key);
  };
}

/** Called under the same lock as the updater. No writes until every value encodes. */
export function applyPatch(
  store: MMKVStore,
  keys: SnapshotKeys,
  patch: object,
  replace: boolean,
): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || patch instanceof Promise) {
    throw new TypeError('setState requires a synchronous object update');
  }
  const entries = Object.entries(patch);
  if (replace && entries.length !== Object.keys(keys).length) {
    throw new TypeError('Replacing state requires every selected key');
  }
  const writes = entries.map(([name, value]) => {
    if (!Object.prototype.hasOwnProperty.call(keys, name)) {
      throw new TypeError(`Unknown state property ${JSON.stringify(name)}`);
    }
    return { name, write: prepare(keys[name]!, value) };
  });
  const rejected: string[] = [];
  for (const { name, write } of writes) {
    if (!write(store)) rejected.push(name);
  }
  return rejected;
}
