import { Effect } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import { Key, type MMKVStore, type PlainKey } from 'mhkv-core';

/**
 * Lets a store serve as Effect's own `KeyValueStore`, and so back what Effect builds on one.
 *
 * It is apart from the rest of the package because Effect marks `KeyValueStore` unstable. Strings and
 * bytes are stored as `MMKVStore.setString` and `MMKVStore.setBytes` store them.
 */
export function toKeyValueStore(store: MMKVStore): KeyValueStore.KeyValueStore {
  const attempt = <A>(method: string, body: () => A, key?: string) =>
    Effect.try({
      try: body,
      catch: (cause) =>
        new KeyValueStore.KeyValueStoreError({
          method,
          message: cause instanceof Error ? cause.message : String(cause),
          cause,
          ...(key === undefined ? {} : { key }),
        }),
    });

  // Removing from such a store does nothing, and says nothing.
  const requireWritable = () => {
    if (store.isReadOnly) throw new Error('The store is read-only');
    if (store.isClosed) throw new Error('The store is closed');
    if (store.isSuspended) throw new Error('The store is suspended');
  };

  const requireWritten = (wasWritten: boolean) => {
    if (!wasWritten) throw new Error('The store turned the write away');
  };

  const modify = <T>(method: string, key: PlainKey<T>, f: (value: T) => T) =>
    attempt(
      method,
      () => {
        let modified: T | undefined;
        const wasWritten = store.update(key, (current) => {
          modified = current === undefined ? undefined : f(current);
          return modified;
        });
        requireWritten(wasWritten);
        return modified;
      },
      key.name,
    );

  return KeyValueStore.make({
    get: (key) => attempt('get', () => store.getString(key), key),
    getUint8Array: (key) => attempt('getUint8Array', () => store.getBytes(key), key),
    set: (key, value) => attempt('set', () => requireWritten(store.set(key, value)), key),
    remove: (key) =>
      attempt(
        'remove',
        () => {
          requireWritable();
          store.remove(key);
        },
        key,
      ),
    clear: attempt('clear', () => {
      requireWritable();
      store.removeAll();
    }),
    clearPrefix: (prefix) =>
      attempt('clearPrefix', () => {
        requireWritable();
        store.withExclusiveLock((locked) =>
          locked.removeMany(locked.getAllKeys().filter((key) => key.startsWith(prefix))),
        );
      }),
    size: attempt('size', () => store.count),
    keys: attempt('keys', () => store.getAllKeys()),
    modify: (key, f) => modify('modify', Key.string(key), f),
    modifyUint8Array: (key, f) => modify('modifyUint8Array', Key.bytes(key), f),
    has: (key) => attempt('has', () => store.contains(key), key),
  });
}
