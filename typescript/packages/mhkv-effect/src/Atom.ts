import { Result } from 'effect';
import { Atom } from 'effect/reactivity';
import type { MMKVKey, MMKVStore, SnapshotKeys } from 'mhkv-core';
import { KEY_READ, readSnapshot, subscribeSnapshot } from 'mhkv-core/keys';
import { codingError, type CodingError } from './errors.js';
import { present, type ReadValue } from './observations.js';
import type { EffectStore } from './store.js';

/** A coded key carries its decoding error as data so that a later write can recover. */
export type Observed<K extends MMKVKey<any>> = K extends MMKVKey<any, boolean, infer C>
  ? C extends false ? ReadValue<K> : Result.Result<ReadValue<K>, CodingError>
  : never;

/** A decoding failure affects only the key whose value could not be read. */
export type SnapshotState<K extends SnapshotKeys> = { readonly [P in keyof K]: Observed<K[P]> };

function read(key: MMKVKey<any>, store?: MMKVStore): unknown {
  const value = () => present(key, store ? key[KEY_READ](store) : key.defaultValue);
  if (!key.isCoded) return value();
  try {
    return Result.succeed(value());
  } catch (error) {
    return Result.fail(codingError(error));
  }
}

/** A synchronous, read-only atom that subscribes while mounted in an AtomRegistry. */
export function make<K extends MMKVKey<any>>(source: EffectStore, key: K): Atom.Atom<Observed<K>> {
  const { store } = source;
  return Atom.readable((get) => {
    const current = () => read(key, store) as Observed<K>;
    if (!store.isClosed) {
      const sub = store.subscribeKey(key, () => get.setSelf(current()));
      get.addFinalizer(() => sub.cancel());
    }
    return current();
  });
}

/** Observe a set of keys together. Each update reads them under one exclusive lock. */
export function snapshot<K extends SnapshotKeys>(source: EffectStore, keys: K): Atom.Atom<SnapshotState<K>> {
  const { store } = source;
  const selection = { ...keys };
  const current = (): SnapshotState<K> => {
    const result = readSnapshot(store, selection, (key) => read(key, store));
    if (result.locked) return result.value as SnapshotState<K>;
    // Closed or suspended stores read as missing, including defaults for defaulted keys.
    return Object.fromEntries(
      Object.entries(selection).map(([name, key]) => [name, read(key)]),
    ) as SnapshotState<K>;
  };
  return Atom.readable((get) => {
    if (!store.isClosed) {
      const sub = subscribeSnapshot(store, selection, () => get.setSelf(current()));
      get.addFinalizer(() => sub.cancel());
    }
    return current();
  });
}
