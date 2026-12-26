import { atom, type Atom } from 'jotai/vanilla';
import type { CoreSnapshot, MMKVStore, SnapshotKeys } from 'mhkv-core';
import { readSnapshot, subscribeSnapshot } from 'mhkv-core/keys';
import { read, revisionAtom, type WithResult } from './observation.js';

/** Read a selection under one lock and subscribe once per mounted Jotai store. */
export function atomWithMMKVSnapshot<K extends SnapshotKeys>(
  keys: K,
  store: MMKVStore,
  options?: { errors?: 'throw' },
): Atom<CoreSnapshot<K>>;
/** Keep a failed decode local to its field by returning a KeyResult for each coded key. */
export function atomWithMMKVSnapshot<K extends SnapshotKeys>(
  keys: K,
  store: MMKVStore,
  options: { errors: 'result' },
): Atom<{ readonly [P in keyof K]: WithResult<K[P]> }>;
export function atomWithMMKVSnapshot(
  keys: SnapshotKeys,
  store: MMKVStore,
  { errors = 'throw' }: { errors?: 'throw' | 'result' } = {},
) {
  const selection = { ...keys };
  const revision = revisionAtom(store, (refresh) => subscribeSnapshot(store, selection, refresh));
  return atom((get) => {
    get(revision);
    const result = readSnapshot(store, selection, (key) => read(key, errors, store));
    if (result.locked) return result.value;
    // Closed and suspended stores read as missing, including any key defaults.
    return Object.fromEntries(
      Object.entries(selection).map(([name, key]) => [name, read(key, errors)]),
    );
  });
}
