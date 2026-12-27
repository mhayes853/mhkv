import { Key, type ChangeBatch, type MMKVKey } from 'mhkv-core';
import { Mode, open, openTemporary } from 'node-mhkv';
import { expect, test } from 'vitest';
import { codingError } from '../../../test-support/coding-error.js';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { createFieldsKey, type MMKVFieldsKey } from '../src/index.js';
import {
  adapter,
  bigint,
  json,
  nullable,
  number,
  object,
  optional,
  string,
  type TestSchema,
} from './adapter.js';

interface Settings {
  readonly size: number;
  readonly name: string | null;
  readonly tags: readonly string[];
  readonly sync: { readonly count: bigint; readonly note?: string };
}

interface SettingsFields {
  readonly size: MMKVKey<number, true>;
  readonly name: MMKVKey<string | null, true>;
  readonly tags: MMKVKey<readonly string[], false>;
  readonly sync: {
    readonly count: MMKVKey<bigint, false>;
    readonly note: MMKVKey<string, false>;
  };
}

const settings: MMKVFieldsKey<Settings, false, SettingsFields> = createFieldsKey(
  'settings',
  object({
    size: optional(number, 16),
    name: nullable(string),
    tags: json,
    sync: object({ count: bigint, note: optional(string) }),
  }),
  adapter,
);
const sample: Settings = { size: 14, name: 'blob', tags: ['a'], sync: { count: 3n, note: 'hi' } };

const point = (options?: { default: unknown }): MMKVFieldsKey<any, any, any> =>
  createFieldsKey('point', object({ x: number, y: number }), adapter, options);

test('a missing value removes its key, and other keys under the prefix are left alone', () => {
  using store = openTemporary();
  store.set('settings.other', 'kept');
  expect(store.get(settings)).toBeUndefined();
  expect(store.contains(settings)).toBe(false);

  expect(store.set(settings, sample)).toBe(true);
  expect([...store.keys].sort()).toStrictEqual([
    'settings.name',
    'settings.other',
    'settings.size',
    'settings.sync.count',
    'settings.sync.note',
    'settings.tags',
  ]);
  const smaller: Settings = { ...sample, name: null, sync: { count: 4n } };
  expect(store.set(settings, smaller)).toBe(true);
  expect(store.contains('settings.name')).toBe(false);
  expect(store.contains('settings.sync.note')).toBe(false);
  expect(store.get(settings)).toStrictEqual(smaller);

  expect(store.contains(settings)).toBe(true);
  expect(store.remove(settings)).toBe(true);
  expect(store.remove(settings)).toBe(false);
  expect([...store.keys]).toStrictEqual(['settings.other']);
});

test('update() changes the object under one lock, and tells listeners once', () => {
  using store = openTemporary();
  store.set(settings, sample);
  const batches: ChangeBatch[] = [];
  using _subscription = store.subscribeKey(settings, (batch) => batches.push(batch));
  const seen: unknown[] = [];
  using _values = store.subscribeValue(settings, (result) => {
    seen.push(result.ok && result.value?.size);
  });

  expect(store.update(settings, (s) => s && { ...s, name: 'new', size: 20 })).toBe(true);
  expect(batches.length).toBe(1);
  expect(batches[0]?.hasChangeCandidate(settings)).toBe(true);
  expect(batches[0]?.get(settings)?.name).toBe('new');
  expect(seen).toStrictEqual([14, 20]);

  // A key that is not a field of the object is not a change to it.
  store.set('settings.other', 1);
  store.set('elsewhere', 1);
  expect(batches.length).toBe(1);
  store.withExclusiveLock((s) => {
    s.set('settings.other', 2);
    s.set(settings.fields.size, 21);
  });
  expect(batches[1]?.keys).toStrictEqual(['settings.size']);

  expect(store.update(settings, () => undefined)).toBe(true);
  expect(seen).toStrictEqual([14, 20, 21, undefined]);
});

test('values() follows the object', async () => {
  using store = openTemporary();
  const values = store.values(point())[Symbol.asyncIterator]();
  expect(await values.next()).toStrictEqual({ done: false, value: undefined });
  store.set(point(), { x: 1, y: 2 });
  expect(await values.next()).toStrictEqual({ done: false, value: { x: 1, y: 2 } });
  await values.return?.();
});

test('a default stands in for an object with none of its keys', () => {
  using store = openTemporary();
  const key = point({ default: { x: 0, y: 0 } });
  expect(key.hasDefault).toBe(true);
  expect(store.get(key)).toStrictEqual({ x: 0, y: 0 });
  store.set(key.fields.x, 1);
  expect(() => store.get(key)).toThrow(codingError());
});

test('a field on its own is missing or has what the schema fills in', () => {
  using store = openTemporary();
  const { fields } = settings;
  expect(store.get(fields.size)).toBe(16);
  expect(fields.size.defaultValue).toBe(16);
  expect(store.get(fields.name)).toBeNull();
  expect(store.get(fields.tags)).toBeUndefined();
  expect(store.update(fields.size, (size) => size + 1)).toBe(true);
  expect(store.getDouble('settings.size')).toBe(17);
  expect(() => store.set(fields.size, 'no' as never)).toThrow(codingError({ key: 'settings.size' }));
});

test('an error names the key, and nothing is written', () => {
  using store = openTemporary();
  store.set(settings, sample);
  const { sync } = sample;
  expect(() => store.set(settings, { ...sample, name: 'new', size: 'no' as never })).toThrow(codingError({
    key: 'settings',
    operation: 'encode',
  }));
  // Does not fit the store's type, which the schema cannot know.
  expect(() => store.set(settings, { ...sample, sync: { ...sync, count: 2n ** 64n } })).toThrow(codingError({
    key: 'settings.sync.count',
    operation: 'encode',
  }));
  expect(() => store.set(settings, { ...sample, tags: (() => {}) as never })).toThrow(codingError({
    key: 'settings.tags',
    operation: 'encode',
  }));
  expect(store.get(settings)).toStrictEqual(sample);

  store.setString('settings.tags', '[');
  expect(() => store.get(settings)).toThrow(codingError({ key: 'settings.tags', operation: 'decode' }));
});

test('the prefix, the separator and the storage of a field can be chosen', () => {
  using store = openTemporary();
  const counts = createFieldsKey(
    '',
    object({ a: number, b: object({ c: bigint, d: json }) }),
    adapter,
    { separator: '/', storage: { a: Key.int32, b: { c: Key.uint64, d: Key.strings } } },
  );
  const stored = { a: 3, b: { c: 2n ** 63n, d: ['x'] } };
  store.set(counts, stored);
  expect([...store.keys].sort()).toStrictEqual(['a', 'b/c', 'b/d']);
  expect(store.getInt32('a')).toBe(3);
  expect(store.getUint64('b/c')).toBe(2n ** 63n);
  expect(store.getStrings('b/d')).toStrictEqual(['x']);
  expect(store.get(counts)).toStrictEqual(stored);
  const batches: ChangeBatch[] = [];
  using _subscription = store.subscribeKey(counts, (batch) => batches.push(batch));
  store.set('other', 1);
  store.set(counts.fields.b.c, 1n);
  expect(batches.map((batch) => batch.keys)).toStrictEqual([['b/c']]);
});

test('an integer has to fit the type it is stored as', () => {
  using store = openTemporary();
  const schema = object({ i32: number, u32: number, i64: bigint, u64: bigint });
  const integers = createFieldsKey('n', schema, adapter, {
    storage: { i32: Key.int32, u32: Key.uint32, i64: Key.int64, u64: Key.uint64 },
  });
  const largest = { i32: 2 ** 31 - 1, u32: 2 ** 32 - 1, i64: 2n ** 63n - 1n, u64: 2n ** 64n - 1n };
  const smallest = { i32: -(2 ** 31), u32: 0, i64: -(2n ** 63n), u64: 0n };
  for (const value of [largest, smallest]) {
    expect(store.set(integers, value)).toBe(true);
    expect(store.get(integers)).toStrictEqual(value);
  }
  const outside = [
    { i32: 2 ** 31 },
    { i32: 0.5 },
    { u32: 2 ** 32 },
    { u32: -1 },
    { i64: 2n ** 63n },
    { u64: -1n },
  ];
  for (const value of outside) {
    expect(() => store.set(integers, { ...largest, ...value })).toThrow(expect.objectContaining({
      key: `n.${Object.keys(value)[0]}`,
    }));
    expect(store.get(integers)).toStrictEqual(smallest);
  }
});

test('a field that takes both null and a missing value is stored as JSON', () => {
  using store = openTemporary();
  const key = createFieldsKey(
    'k',
    object({ id: number, note: optional(nullable(string)), at: optional(nullable(object({ x: number }))) }),
    adapter,
  );
  store.set(key, { id: 1, note: null, at: { x: 2 } });
  expect(store.getString('k.note')).toBe('null');
  expect(store.getString('k.at')).toBe('{"x":2}');
  expect(store.get(key)).toStrictEqual({ id: 1, note: null, at: { x: 2 } });
  store.set(key, { id: 1 });
  expect([...store.keys]).toStrictEqual(['k.id']);
  expect(store.get(key)).toStrictEqual({ id: 1 });
});

test('fields are stored under the names of the encoded object', () => {
  using store = openTemporary();
  const key = createFieldsKey('k', object({ a: number, b: number }, { a: 'b', b: 'a' }), adapter);
  store.set(key, { a: 1, b: 2 });
  expect(store.getDouble('k.b')).toBe(1);
  expect(store.get(key)).toStrictEqual({ a: 1, b: 2 });
  expect(store.get(key.fields.a)).toBe(1);
});

test('a closed store turns every operation away', () => {
  const store = openTemporary();
  store.set(settings, sample);
  store.close();
  expect(store.set(settings, sample)).toBe(false);
  expect(store.set(settings.fields.name, null)).toBe(false);
  expect(store.get(settings)).toBeUndefined();
  expect(store.remove(settings)).toBe(false);
});

test('a read-only store says that nothing was written or removed', () => {
  const directory = temporaryDirectory();
  const writable = open({ directory, mode: Mode.SINGLE_PROCESS });
  writable.set(settings, sample);
  writable.close();
  using store = open({ directory, mode: Mode.SINGLE_PROCESS, readOnly: true });
  expect(store.get(settings)).toStrictEqual(sample);
  expect(store.set(settings, sample)).toBe(false);
  expect(store.set(settings.fields.name, null)).toBe(false);
  expect(store.remove(settings)).toBe(false);
  expect(store.get(settings)).toStrictEqual(sample);
});

test('a schema with no keys of its own to choose is turned away', () => {
  const make = (schema: TestSchema) => () => createFieldsKey('x', schema, adapter);
  expect(make(json)).toThrow(/fields that are known/);
  expect(make(object({ 'a.b': string, a: object({ b: string }) }))).toThrow(/one key/);
  const fields: Record<string, TestSchema> = {};
  const recursive = object(fields);
  fields['child'] = optional(recursive);
  expect(make(recursive)).toThrow(/lazy/);
});
