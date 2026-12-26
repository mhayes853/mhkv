import type { MMKVStore } from './store.js';

/** The synchronous Web Storage API, usable without DOM types. */
export interface MMKVLocalStorage {
  /** Number of keys in this storage area. */
  readonly length: number;
  /** The key at a zero-based index, or null if out of bounds. */
  key(index: number): string | null;
  /** Read a string or return null for a missing key. */
  getItem(key: string): string | null;
  /** Store a string, replacing any previous value. */
  setItem(key: string, value: string): void;
  /** Remove a key if present. */
  removeItem(key: string): void;
  /** Remove all entries in this storage area. */
  clear(): void;
}

export interface LocalStorageOptions {
  /** Literal prefix shared by all keys in this area. Defaults to the entire store. */
  readonly prefix?: string;
  /** Package name for diagnostics. Defaults to mhkv-core. */
  readonly logSource?: string;
  /** Called when MMKV rejects setItem or removeItem, even if warnings are muted. */
  readonly onWriteRejected?: (key: string) => void;
}

/**
 * A localStorage-compatible view over a store or a prefix reserved for strings.
 * Without a prefix, clear() removes every key, including keys of other types.
 */
export function createLocalStorage(
  store: MMKVStore,
  { prefix = '', logSource = 'mhkv-core', onWriteRejected }: LocalStorageOptions = {},
): MMKVLocalStorage {
  if (prefix.includes('\0')) throw new TypeError('A storage prefix cannot contain NUL');

  const keys = () => store.getAllKeys().filter((name) => name.startsWith(prefix));

  function rejected(operation: 'setItem' | 'removeItem', key: string): void {
    const message = `MMKV rejected ${operation} for key ${JSON.stringify(key)}`;
    store.log.write('warning', logSource, message, operation);
    onWriteRejected?.(key);
  }

  return {
    get length() {
      return prefix ? keys().length : store.count;
    },
    key(index) {
      return keys()[index >>> 0]?.slice(prefix.length) ?? null;
    },
    getItem(key) {
      const name = prefix + String(key);
      return name.includes('\0') ? null : store.getString(name) ?? null;
    },
    setItem(key, value) {
      const name = prefix + String(key);
      const text = String(value);
      // The C interface takes NUL-terminated strings. Never write a truncated key or value.
      if (name.includes('\0') || text.includes('\0') || !store.setString(name, text)) {
        rejected('setItem', key);
      }
    },
    removeItem(key) {
      const name = prefix + String(key);
      if (name.includes('\0')) return;
      // A missing key is a successful no-op, even though remove returns false.
      const result = store.withExclusiveLock(() => !store.contains(name) || store.remove(name));
      if (!result.locked || !result.value) rejected('removeItem', key);
    },
    clear() {
      if (!prefix) return store.removeAll();
      store.withExclusiveLock(() => store.removeMany(keys()));
    },
  };
}
