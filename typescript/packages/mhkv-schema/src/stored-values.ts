import type { PlainKey, WriteOptions } from 'mhkv-core';
import { KEY_READ, KEY_WRITE, type KeyReader, type KeyValueWriter } from 'mhkv-core/keys';

/** What some of the keys of a store hold, by name. A key that is not in it has no value. */
export type StoredValues = Map<string, unknown>;

/** Reads `keys` as one state of the store, which a write by another process cannot split. */
export function readStoredValues(
  reader: KeyReader,
  keys: readonly PlainKey<unknown>[],
): StoredValues {
  const values: StoredValues = new Map();
  // A store that gives no lock, since it is closed or suspended, has no values to read either.
  reader.withExclusiveLock(() => {
    for (const key of keys) {
      const value = key[KEY_READ](reader);
      if (value !== undefined) values.set(key.name, value);
    }
  });
  return values;
}

/** Makes `keys` hold `values` as one change, and returns whether the store took all of it. */
export function writeStoredValues(
  writer: KeyValueWriter,
  keys: readonly PlainKey<unknown>[],
  values: StoredValues,
  options: WriteOptions | undefined,
): boolean {
  let isWritten = true;
  const { locked } = writer.withExclusiveLock(() => {
    for (const key of keys) {
      const isKeyWritten = values.has(key.name)
        ? key[KEY_WRITE](writer, values.get(key.name), options)
        : removeValue(writer, key.name);
      isWritten = isKeyWritten && isWritten;
    }
  });
  return locked && isWritten;
}

function removeValue(writer: KeyValueWriter, name: string): boolean {
  // A store that turns a removal away says the same as one that has no such key.
  return writer.remove(name) || !writer.contains(name);
}
