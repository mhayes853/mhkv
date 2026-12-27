import type { WritableAtom } from 'jotai/vanilla';
import { createJSONStorage, type RESET } from 'jotai/vanilla/utils';
import { createLocalStorage, Key, type MMKVStore } from 'mhkv-core';

declare const mmkvStorage: unique symbol;

/** A synchronous JSON adapter reusable across Jotai atoms of different types. */
export interface MMKVStorage {
  readonly [mmkvStorage]: true;
  /** Read JSON or use the initial value for a missing or malformed entry. */
  getItem<T>(key: string, initial: T): T;
  /** Serialize the value and write it as a string. */
  setItem<T>(key: string, value: T): void;
  /** Remove the entry when an atom is reset. */
  removeItem(key: string): void;
  /** Follow changes until the returned cleanup function is called. */
  subscribe<T>(key: string, callback: (value: T) => void, initial: T): () => void;
}

// Jotai infers unknown from a generic getItem. Only for this adapter, infer T
// entirely from the initial value so one adapter can serve unrelated atoms.
declare module 'jotai/vanilla/utils' {
  function atomWithStorage<T>(
    key: string,
    initialValue: T,
    storage: MMKVStorage,
    options?: { getOnInit?: boolean },
  ): WritableAtom<T, [T | typeof RESET | ((current: T) => T | typeof RESET)], void>;
}

/**
 * JSON storage for Jotai's atomWithStorage. Rejected writes warn and refresh mounted
 * atoms. Use atomWithMMKV for boolean write results and locked functional updates.
 */
export function createMMKVStorage(store: MMKVStore): MMKVStorage {
  type Listener = (value: string | null) => void;
  const listeners = new Map<string, Set<Listener>>();
  const storage = createLocalStorage(store, {
    logSource: 'mhkv-jotai',
    onWriteRejected(key) {
      // Jotai already published the attempted value. No change batch will arrive.
      const group = listeners.get(key);
      if (!group) return;
      const stored = storage.getItem(key);
      for (const notify of group) notify(stored);
    },
  });

  return createJSONStorage<unknown>(() => ({
    getItem: storage.getItem,
    setItem: storage.setItem,
    removeItem: storage.removeItem,
    subscribe(key: string, callback: Listener) {
      const sub = store.subscribeValue(Key.string(key), (value) => callback(value ?? null));
      const group = listeners.get(key) ?? new Set<Listener>();
      group.add(callback);
      listeners.set(key, group);
      return () => {
        sub.cancel();
        if (group.delete(callback) && group.size === 0) listeners.delete(key);
      };
    },
  })) as MMKVStorage;
}
