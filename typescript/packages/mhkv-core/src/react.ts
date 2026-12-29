import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { MMKVConfiguration, MHKVClient } from './client.js';
import { KEY_FIELDS, type MMKVKey } from './keys.js';
import type { MMKVStore } from './store.js';
import type { SyncableMMKVStore } from './syncable-store.js';

export type ValueHookResult<T> = readonly [
  value: T,
  setValue: (value: T | undefined) => void,
];

export interface MMKVReactHooks<Store extends MMKVStore = SyncableMMKVStore> {
  useMMKV(configuration?: MMKVConfiguration): Store;
  useMMKVString(key: string, instance?: MMKVStore): ValueHookResult<string | undefined>;
  useMMKVNumber(key: string, instance?: MMKVStore): ValueHookResult<number | undefined>;
  useMMKVBoolean(key: string, instance?: MMKVStore): ValueHookResult<boolean | undefined>;
  useMMKVBuffer(key: string, instance?: MMKVStore): ValueHookResult<ArrayBuffer | undefined>;
  useMMKVObject<T>(key: string, instance?: MMKVStore): ValueHookResult<T | undefined>;
  useMMKVKeys(instance?: MMKVStore): string[];
  useMMKVListener(listener: (key: string) => void, instance?: MMKVStore): void;
  useMMKVKey<T>(key: MMKVKey<T, true, boolean>, instance?: MMKVStore): ValueHookResult<T>;
  useMMKVKey<T>(
    key: MMKVKey<T, false, boolean>,
    instance?: MMKVStore,
  ): ValueHookResult<T | undefined>;
}

/** How a hook reads the value of a key, and writes one that is not `undefined`. */
interface ValueAccess<T> {
  read(store: MMKVStore, key: string): T | undefined;
  write(store: MMKVStore, key: string, value: T): void;
}

const STRING: ValueAccess<string> = {
  read: (store, key) => store.getString(key),
  write: (store, key, value) => store.setString(key, value),
};
const NUMBER: ValueAccess<number> = {
  read: (store, key) => store.getNumber(key),
  write: (store, key, value) => store.setDouble(key, value),
};
const BOOLEAN: ValueAccess<boolean> = {
  read: (store, key) => store.getBoolean(key),
  write: (store, key, value) => store.setBoolean(key, value),
};
const BUFFER: ValueAccess<ArrayBuffer> = {
  read: (store, key) => store.getBuffer(key),
  write: (store, key, value) => store.setBytes(key, value),
};
const JSON_VALUE: ValueAccess<any> = {
  read: (store, key) => store.getJSON(key),
  write: (store, key, value) => store.setJSON(key, value),
};

/**
 * Creates React hooks backed by `useSyncExternalStore` for a `MHKVClient`.
 * Compatible with `react-native-mmkv` v4 hooks plus typed-key `useMMKVKey`.
 */
export function createReactHooks<Store extends MMKVStore>(
  client: MHKVClient<Store>,
): MMKVReactHooks<Store> {
  let defaultStore: Store | null = null;

  const resolveDefaultStore = (): Store => {
    if (defaultStore === null || defaultStore.isClosed) {
      defaultStore = client.createMMKV();
    }
    return defaultStore;
  };

  const resolveStore = (instance: MMKVStore | undefined): MMKVStore =>
    instance ?? resolveDefaultStore();

  function useCachedSnapshot<T>(
    store: MMKVStore,
    cacheKey: string | null,
    subscribeToStore: (onStoreChange: () => void) => () => void,
    read: () => T,
  ): T {
    const versionRef = useRef(0);
    const cacheRef = useRef<{ store: MMKVStore; cacheKey: string | null; version: number; value: T } | null>(null);

    const subscribe = useCallback(
      (onStoreChange: () => void) => {
        const unsubscribe = subscribeToStore(() => {
          versionRef.current += 1;
          onStoreChange();
        });
        // React reads once more after subscribing, which has to find a write made since the render.
        versionRef.current += 1;
        return unsubscribe;
      },
      [subscribeToStore],
    );

    const getSnapshot = useCallback((): T => {
      const cur = cacheRef.current;
      if (cur !== null && cur.store === store && cur.cacheKey === cacheKey && cur.version === versionRef.current) {
        return cur.value;
      }
      const value = read();
      cacheRef.current = { store, cacheKey, version: versionRef.current, value };
      return value;
    }, [store, cacheKey, read]);

    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  }

  function useKeyState<T>(
    key: string,
    instance: MMKVStore | undefined,
    access: ValueAccess<T>,
    // Only given for an object stored under several keys, so that a key made anew by each render
    // does not subscribe anew.
    target: string | MMKVKey<any, boolean, boolean> = key,
  ): ValueHookResult<T | undefined> {
    const store = resolveStore(instance);
    const subscribeToKey = useCallback(
      (onChange: () => void) => {
        const sub = store.subscribeKey(target, onChange);
        return () => sub.cancel();
      },
      [store, target],
    );
    const read = useCallback(() => access.read(store, key), [store, key, access]);
    const value = useCachedSnapshot(store, key, subscribeToKey, read);
    const setValue = useCallback(
      (next: T | undefined) => {
        if (next === undefined) store.remove(target);
        else access.write(store, key, next);
      },
      [store, key, target, access],
    );
    return [value, setValue];
  }

  function useMMKV(configuration?: MMKVConfiguration): Store {
    const id = configuration?.id;
    const path = configuration?.path;
    const encryptionKey = configuration?.encryptionKey;
    const mode = configuration?.mode;
    const readOnly = configuration?.readOnly;
    return useMemo(
      () => (configuration === undefined ? resolveDefaultStore() : client.createMMKV(configuration)),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [id, path, encryptionKey, mode, readOnly],
    );
  }

  function useMMKVKeys(instance?: MMKVStore): string[] {
    const store = resolveStore(instance);
    const subscribeAll = useCallback(
      (onChange: () => void) => {
        const sub = store.subscribe(onChange);
        return () => sub.cancel();
      },
      [store],
    );
    const read = useCallback(() => store.getAllKeys(), [store]);
    return useCachedSnapshot(store, null, subscribeAll, read);
  }

  function useMMKVListener(listener: (key: string) => void, instance?: MMKVStore): void {
    const store = resolveStore(instance);
    const listenerRef = useRef(listener);
    listenerRef.current = listener;

    useEffect(() => {
      const sub = store.addOnValueChangedListener((key) => listenerRef.current(key));
      return () => sub.cancel();
    }, [store]);
  }

  function useMMKVKey<T>(key: MMKVKey<T, true, boolean>, instance?: MMKVStore): ValueHookResult<T>;
  function useMMKVKey<T>(key: MMKVKey<T, false, boolean>, instance?: MMKVStore): ValueHookResult<T | undefined>;
  function useMMKVKey<T>(key: MMKVKey<T, boolean, boolean>, instance?: MMKVStore): ValueHookResult<T | undefined> {
    const access = useMemo(
      (): ValueAccess<T> => ({
        read: (store) => store.get(key as MMKVKey<T, false, boolean>),
        write: (store, _name, value) => store.set(key, value),
      }),
      [key],
    );
    return useKeyState(key.name, instance, access, key[KEY_FIELDS] ? key : key.name);
  }

  return {
    useMMKV,
    useMMKVString: (key, instance) => useKeyState(key, instance, STRING),
    useMMKVNumber: (key, instance) => useKeyState(key, instance, NUMBER),
    useMMKVBoolean: (key, instance) => useKeyState(key, instance, BOOLEAN),
    useMMKVBuffer: (key, instance) => useKeyState(key, instance, BUFFER),
    useMMKVObject: (key, instance) => useKeyState(key, instance, JSON_VALUE),
    useMMKVKeys,
    useMMKVListener,
    useMMKVKey,
  };
}
