import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Key, KeyCodingError, type ChangeBatch, type MMKVKey } from 'mhkv-core';
import { Mode, open, openTemporary } from 'node-mhkv';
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
  assert.equal(store.get(settings), undefined);
  assert.equal(store.contains(settings), false);

  assert.equal(store.set(settings, sample), true);
  assert.deepEqual([...store.keys].sort(), [
    'settings.name',
    'settings.other',
    'settings.size',
    'settings.sync.count',
    'settings.sync.note',
    'settings.tags',
  ]);
  const smaller: Settings = { ...sample, name: null, sync: { count: 4n } };
  assert.equal(store.set(settings, smaller), true);
  assert.equal(store.contains('settings.name'), false);
  assert.equal(store.contains('settings.sync.note'), false);
  assert.deepEqual(store.get(settings), smaller);

  assert.equal(store.contains(settings), true);
  assert.equal(store.remove(settings), true);
  assert.equal(store.remove(settings), false);
  assert.deepEqual([...store.keys], ['settings.other']);
});

test('update() changes the object under one lock, and tells listeners once', () => {
  using store = openTemporary();
  store.set(settings, sample);
  const batches: ChangeBatch[] = [];
  using _subscription = store.subscribeKey(settings, (batch) => batches.push(batch));
  const seen: unknown[] = [];
  using _values = store.subscribeValue(settings, (result) => {
    assert.ok(result.ok);
    seen.push(result.value?.size);
  });

  assert.equal(store.update(settings, (s) => s && { ...s, name: 'new', size: 20 }), true);
  assert.equal(batches.length, 1);
  assert.equal(batches[0]?.hasChangeCandidate(settings), true);
  assert.equal(batches[0]?.get(settings)?.name, 'new');
  assert.deepEqual(seen, [14, 20]);

  // A key that is not a field of the object is not a change to it.
  store.set('settings.other', 1);
  store.set('elsewhere', 1);
  assert.equal(batches.length, 1);
  store.withExclusiveLock((s) => {
    s.set('settings.other', 2);
    s.set(settings.fields.size, 21);
  });
  assert.deepEqual(batches[1]?.keys, ['settings.size']);

  assert.equal(store.update(settings, () => undefined), true);
  assert.deepEqual(seen, [14, 20, 21, undefined]);
});

test('values() follows the object', async () => {
  using store = openTemporary();
  const values = store.values(point())[Symbol.asyncIterator]();
  assert.deepEqual(await values.next(), { done: false, value: undefined });
  store.set(point(), { x: 1, y: 2 });
  assert.deepEqual(await values.next(), { done: false, value: { x: 1, y: 2 } });
  await values.return?.();
});

test('a default stands in for an object with none of its keys', () => {
  using store = openTemporary();
  const key = point({ default: { x: 0, y: 0 } });
  assert.equal(key.hasDefault, true);
  assert.deepEqual(store.get(key), { x: 0, y: 0 });
  store.set(key.fields.x, 1);
  assert.throws(() => store.get(key), KeyCodingError);
});

test('a field on its own is missing or has what the schema fills in', () => {
  using store = openTemporary();
  const { fields } = settings;
  assert.equal(store.get(fields.size), 16);
  assert.equal(fields.size.defaultValue, 16);
  assert.equal(store.get(fields.name), null);
  assert.equal(store.get(fields.tags), undefined);
  assert.equal(store.update(fields.size, (size) => size + 1), true);
  assert.equal(store.getDouble('settings.size'), 17);
  assert.throws(() => store.set(fields.size, 'no' as never), { key: 'settings.size' });
});

test('an error names the key, and nothing is written', () => {
  using store = openTemporary();
  store.set(settings, sample);
  const { sync } = sample;
  assert.throws(() => store.set(settings, { ...sample, name: 'new', size: 'no' as never }), {
    key: 'settings',
    operation: 'encode',
  });
  // Does not fit the store's type, which the schema cannot know.
  assert.throws(() => store.set(settings, { ...sample, sync: { ...sync, count: 2n ** 64n } }), {
    key: 'settings.sync.count',
    operation: 'encode',
  });
  assert.throws(() => store.set(settings, { ...sample, tags: (() => {}) as never }), {
    key: 'settings.tags',
    operation: 'encode',
  });
  assert.deepEqual(store.get(settings), sample);

  store.setString('settings.tags', '[');
  assert.throws(() => store.get(settings), { key: 'settings.tags', operation: 'decode' });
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
  assert.deepEqual([...store.keys].sort(), ['a', 'b/c', 'b/d']);
  assert.equal(store.getInt32('a'), 3);
  assert.equal(store.getUint64('b/c'), 2n ** 63n);
  assert.deepEqual(store.getStrings('b/d'), ['x']);
  assert.deepEqual(store.get(counts), stored);
  const batches: ChangeBatch[] = [];
  using _subscription = store.subscribeKey(counts, (batch) => batches.push(batch));
  store.set('other', 1);
  store.set(counts.fields.b.c, 1n);
  assert.deepEqual(
    batches.map((batch) => batch.keys),
    [['b/c']],
  );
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
    assert.equal(store.set(integers, value), true);
    assert.deepEqual(store.get(integers), value);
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
    assert.throws(() => store.set(integers, { ...largest, ...value }), {
      name: 'KeyCodingError',
      key: `n.${Object.keys(value)[0]}`,
    });
    assert.deepEqual(store.get(integers), smallest);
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
  assert.equal(store.getString('k.note'), 'null');
  assert.equal(store.getString('k.at'), '{"x":2}');
  assert.deepEqual(store.get(key), { id: 1, note: null, at: { x: 2 } });
  store.set(key, { id: 1 });
  assert.deepEqual([...store.keys], ['k.id']);
  assert.deepEqual(store.get(key), { id: 1 });
});

test('fields are stored under the names of the encoded object', () => {
  using store = openTemporary();
  const key = createFieldsKey('k', object({ a: number, b: number }, { a: 'b', b: 'a' }), adapter);
  store.set(key, { a: 1, b: 2 });
  assert.equal(store.getDouble('k.b'), 1);
  assert.deepEqual(store.get(key), { a: 1, b: 2 });
  assert.equal(store.get(key.fields.a), 1);
});

test('a closed store turns every operation away', () => {
  const store = openTemporary();
  store.set(settings, sample);
  store.close();
  assert.equal(store.set(settings, sample), false);
  assert.equal(store.set(settings.fields.name, null), false);
  assert.equal(store.get(settings), undefined);
  assert.equal(store.remove(settings), false);
});

test('a read-only store says that nothing was written or removed', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mhkv-schema-'));
  try {
    const writable = open({ directory, mode: Mode.SINGLE_PROCESS });
    writable.set(settings, sample);
    writable.close();
    using store = open({ directory, mode: Mode.SINGLE_PROCESS, readOnly: true });
    assert.deepEqual(store.get(settings), sample);
    assert.equal(store.set(settings, sample), false);
    assert.equal(store.set(settings.fields.name, null), false);
    assert.equal(store.remove(settings), false);
    assert.deepEqual(store.get(settings), sample);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a schema with no keys of its own to choose is turned away', () => {
  const make = (schema: TestSchema) => () => createFieldsKey('x', schema, adapter);
  assert.throws(make(json), /fields that are known/);
  assert.throws(make(object({ 'a.b': string, a: object({ b: string }) })), /one key/);
  const fields: Record<string, TestSchema> = {};
  const recursive = object(fields);
  fields['child'] = optional(recursive);
  assert.throws(make(recursive), /lazy/);
});
