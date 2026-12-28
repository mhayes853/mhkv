import { createLocalStorage, type LocalStorageOptions, type MMKVStore } from 'mhkv-core';
import { createJSONStorage, type PersistStorage } from 'zustand/middleware';

/** MMKV string storage options and Zustand's JSON replacer and reviver. */
export type MMKVStorageOptions = Pick<LocalStorageOptions, 'prefix' | 'onWriteRejected'>
  & Parameters<typeof createJSONStorage>[1];

/**
 * Synchronous JSON storage for Zustand's persist middleware. State is the shape
 * returned by partialize. Rejected writes warn and leave Zustand's memory intact.
 */
export function createMMKVStorage<State>(
  store: MMKVStore,
  options?: MMKVStorageOptions,
): PersistStorage<State> {
  const storage = createLocalStorage(store, { ...options, logSource: 'mhkv-zustand' });
  // createJSONStorage only returns undefined when the storage getter throws.
  return createJSONStorage<State>(() => storage, options)!;
}
