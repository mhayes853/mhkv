import { atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { KeyResult, KeyValue, MMKVKey, MMKVStore, Subscription } from 'mhkv-core';
import { KEY_READ } from 'mhkv-core/keys';

export type WithResult<K extends MMKVKey<any>> = K extends MMKVKey<any, boolean, infer C>
  ? C extends false ? KeyValue<K> : KeyResult<KeyValue<K>>
  : never;

export function read(key: MMKVKey<any>, errors: 'throw' | 'result', store?: MMKVStore): unknown {
  const current = () => store ? key[KEY_READ](store) : key.defaultValue;
  if (errors === 'throw' || !key.isCoded) return current();
  try {
    return { ok: true, value: current() };
  } catch (error) {
    return { ok: false, error };
  }
}

// Keep the value in a derived atom so read errors reach the reader, never the native callback.
export function revisionAtom(
  store: MMKVStore,
  subscribe: (refresh: () => void) => Subscription,
): PrimitiveAtom<number> {
  const revision = atom(0);
  revision.onMount = (set) => {
    const refresh = () => set((n) => n + 1);
    const sub = store.isClosed ? undefined : subscribe(refresh);
    refresh(); // Catch changes between the initial read and subscribing, including remounts.
    return () => sub?.cancel();
  };
  return revision;
}
