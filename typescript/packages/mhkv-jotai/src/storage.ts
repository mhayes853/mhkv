import type { WritableAtom } from 'jotai/vanilla';
import { createJSONStorage, type RESET } from 'jotai/vanilla/utils';
import type { MMKVStore } from 'mhkv-core';

declare const mmkvStorage: unique symbol;

interface Storage {
  readonly [mmkvStorage]: true;
  getItem<T>(key: string, initial: T): T;
  setItem<T>(key: string, value: T): void;
  removeItem(key: string): void;
  subscribe<T>(key: string, callback: (value: T) => void, initial: T): () => void;
}

// Jotai infers unknown from a generic getItem. Only for this adapter, infer T
// entirely from the initial value so one adapter can serve unrelated atoms.
declare module 'jotai/vanilla/utils' {
  function atomWithStorage<T>(
    key: string,
    initialValue: T,
    storage: Storage,
    options?: { getOnInit?: boolean },
  ): WritableAtom<T, [T | typeof RESET | ((current: T) => T | typeof RESET)], void>;
}

/**
 * JSON storage for Jotai's atomWithStorage. Rejected writes warn and refresh mounted
 * atoms. Use atomWithMMKV for boolean write results and locked functional updates.
 */
export function createMMKVStorage(store: MMKVStore): Storage {
  const listeners = new Map<string, Set<() => void>>();
  const getItem = (key: string) => store.getString(key) ?? null;

  function rejected(operation: string, key: string): void {
    console.warn(`[mhkv-jotai] MMKV rejected ${operation} for key ${JSON.stringify(key)}`);
    // atomWithStorage already published the optimistic value. No change batch will arrive.
    for (const refresh of listeners.get(key) ?? []) refresh();
  }

  return createJSONStorage<unknown>(() => ({
    getItem,
    setItem(key: string, value: string) {
      if (!store.setString(key, value)) rejected('setItem', key);
    },
    removeItem(key: string) {
      // Removing a missing key is a successful RESET, even though remove returns false.
      const result = store.withExclusiveLock(() => !store.contains(key) || store.remove(key));
      if (!result.locked || !result.value) rejected('removeItem', key);
    },
    subscribe(key: string, callback: (value: string | null) => void) {
      const refresh = () => callback(getItem(key));
      const sub = store.isClosed ? undefined : store.subscribeKey(key, refresh);
      const group = listeners.get(key) ?? new Set<() => void>();
      group.add(refresh);
      listeners.set(key, group);
      refresh();
      return () => {
        sub?.cancel();
        group.delete(refresh);
        if (group.size === 0 && listeners.get(key) === group) listeners.delete(key);
      };
    },
  })) as Storage;
}
