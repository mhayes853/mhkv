import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Key, KeyCodingError, type ChangeBatch, type MMKVKey } from 'mhkv-core';
import { Mode, open, openTemporary } from 'node-mhkv';
import * as z from 'zod';
import * as mini from 'zod/mini';
import { zodFields, zodKey } from '../src/index.js';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const isType = <_T extends true>(): void => {};

const isoDate = z.codec(z.iso.datetime(), z.date(), {
  decode: (iso) => new Date(iso),
  encode: (date) => date.toISOString(),
});

const Settings = z.object({
  theme: z.enum(['light', 'dark']).optional(),
  fontSize: z.number().min(1).default(16),
  sync: z.object({ isEnabled: z.boolean(), at: isoDate.optional() }),
  tags: z.array(z.string()),
  launches: z.bigint(),
  icon: z.instanceof(Uint8Array).optional(),
  nickname: z.string().nullable(),
  note: z.string().nullish(),
});
const settings = zodFields('settings', Settings);

const value: z.output<typeof Settings> = {
  theme: 'dark',
  fontSize: 14,
  sync: { isEnabled: true, at: new Date(5) },
  tags: ['a', 'b'],
  launches: 2n ** 60n,
  icon: new Uint8Array([1, 2]),
  nickname: 'blob',
  note: null,
};

test('each field is stored under its own key, in the type Swift and React Native use', () => {
  using store = openTemporary();
  assert.equal(store.set(settings, value), true);
  assert.deepEqual([...store.keys].sort(), [
    'settings.fontSize',
    'settings.icon',
    'settings.launches',
    'settings.nickname',
    'settings.note',
    'settings.sync.at',
    'settings.sync.isEnabled',
    'settings.tags',
    'settings.theme',
  ]);
  assert.equal(store.getString('settings.theme'), 'dark');
  assert.equal(store.getDouble('settings.fontSize'), 14);
  assert.equal(store.getBoolean('settings.sync.isEnabled'), true);
  assert.equal(store.getString('settings.sync.at'), '1970-01-01T00:00:00.005Z');
  assert.equal(store.getString('settings.tags'), '["a","b"]');
  assert.equal(store.getInt64('settings.launches'), 2n ** 60n);
  assert.deepEqual(store.getBytes('settings.icon'), new Uint8Array([1, 2]));
  assert.equal(store.getString('settings.nickname'), 'blob');
  assert.equal(store.getString('settings.note'), 'null');
  assert.deepEqual(store.get(settings), value);
});

test('a missing value removes its key, and other keys under the prefix are left alone', () => {
  using store = openTemporary();
  store.set('settings.other', 'kept');
  assert.equal(store.get(settings), undefined);
  assert.equal(store.contains(settings), false);

  store.set(settings, value);
  const { theme: _theme, icon: _icon, note: _note, ...rest } = value;
  assert.equal(store.set(settings, { ...rest, nickname: null, sync: { isEnabled: false } }), true);
  assert.equal(store.contains('settings.theme'), false);
  assert.equal(store.contains('settings.nickname'), false);
  assert.equal(store.contains('settings.note'), false);
  assert.equal(store.contains('settings.sync.at'), false);
  assert.deepEqual(store.get(settings), { ...rest, nickname: null, sync: { isEnabled: false } });

  assert.equal(store.contains(settings), true);
  assert.equal(store.remove(settings), true);
  assert.equal(store.remove(settings), false);
  assert.deepEqual([...store.keys], ['settings.other']);
});

test('update() changes the object under one lock, and tells listeners once', () => {
  using store = openTemporary();
  store.set(settings, value);
  const batches: ChangeBatch[] = [];
  using _subscription = store.subscribeKey(settings, (batch) => batches.push(batch));
  const seen: unknown[] = [];
  using _values = store.subscribeValue(settings, (result) => {
    assert.ok(result.ok);
    seen.push(result.value?.fontSize);
  });

  assert.equal(store.update(settings, (s) => s && { ...s, theme: 'light', fontSize: 20 }), true);
  assert.equal(batches.length, 1);
  assert.equal(batches[0]?.hasChangeCandidate(settings), true);
  assert.equal(batches[0]?.get(settings)?.theme, 'light');
  assert.deepEqual(seen, [14, 20]);

  // A key that is not a field of the object is not a change to it.
  store.set('settings.other', 1);
  store.set('elsewhere', 1);
  assert.equal(batches.length, 1);
  store.withExclusiveLock((s) => {
    s.set('settings.other', 2);
    s.set(settings.fields.fontSize, 21);
  });
  assert.deepEqual(batches[1]?.keys, ['settings.fontSize']);

  assert.equal(store.update(settings, () => undefined), true);
  assert.deepEqual(seen, [14, 20, 21, undefined]);
});

test('values() follows the object', async () => {
  using store = openTemporary();
  const point = zodFields('point', z.object({ x: z.number(), y: z.number() }));
  const values = store.values(point)[Symbol.asyncIterator]();
  assert.deepEqual(await values.next(), { done: false, value: undefined });
  store.set(point, { x: 1, y: 2 });
  assert.deepEqual(await values.next(), { done: false, value: { x: 1, y: 2 } });
  await values.return?.();
});

test('each field has a key of its own', () => {
  using store = openTemporary();
  const { fields } = settings;
  assert.equal(store.get(fields.theme), undefined);
  assert.equal(store.get(fields.fontSize), 16);
  assert.equal(fields.fontSize.defaultValue, 16);
  assert.equal(store.get(fields.nickname), null);
  assert.equal(store.get(fields.launches), undefined);

  assert.equal(store.set(fields.sync.at, new Date(7)), true);
  assert.equal(store.getString('settings.sync.at'), '1970-01-01T00:00:00.007Z');
  assert.deepEqual(store.get(fields.sync.at), new Date(7));
  assert.equal(store.update(fields.fontSize, (size) => size + 1), true);
  assert.equal(store.getDouble('settings.fontSize'), 17);
  store.set(fields.nickname, 'a');
  store.set(fields.nickname, null);
  assert.equal(store.contains('settings.nickname'), false);
  store.set(fields.note, null);
  assert.equal(store.get(fields.note), null);

  isType<Equal<typeof fields.theme, MMKVKey<'light' | 'dark', false, true>>>();
  isType<Equal<typeof fields.fontSize, MMKVKey<number, true, true>>>();
  isType<Equal<typeof fields.nickname, MMKVKey<string | null, true, true>>>();
  isType<Equal<typeof fields.note, MMKVKey<string | null, false, true>>>();
  isType<Equal<typeof fields.sync.at, MMKVKey<Date, false, true>>>();
  isType<Equal<typeof fields.tags, MMKVKey<string[], false, true>>>();
});

test('nothing is written unless every field can be read again', () => {
  using store = openTemporary();
  store.set(settings, value);
  const failure = (body: () => unknown): KeyCodingError => {
    try {
      body();
    } catch (error) {
      assert.ok(error instanceof KeyCodingError);
      return error;
    }
    return assert.fail('nothing was thrown');
  };

  const invalid = failure(() => store.set(settings, { ...value, theme: 'light', fontSize: 0 }));
  assert.equal(invalid.key, 'settings');
  assert.equal(invalid.operation, 'encode');
  assert.ok(invalid.cause instanceof z.ZodError);
  assert.deepEqual(invalid.cause.issues[0]?.path, ['fontSize']);
  // Does not fit the store's type, which the schema cannot know.
  assert.equal(failure(() => store.set(settings, { ...value, launches: 2n ** 64n })).key, 'settings.launches');
  assert.deepEqual(store.get(settings), value);

  const field = failure(() => store.set(settings.fields.fontSize, 0));
  assert.equal(field.key, 'settings.fontSize');
  assert.ok(field.cause instanceof z.ZodError);
  assert.deepEqual(field.cause.issues[0]?.path, ['fontSize']);

  // Some fields are there and a required one is not.
  store.remove('settings.tags');
  const partial = failure(() => store.get(settings));
  assert.equal(partial.operation, 'decode');
  assert.ok(partial.cause instanceof z.ZodError);
  store.setString('settings.tags', '[');
  assert.equal(failure(() => store.get(settings)).key, 'settings.tags');
});

test('a default stands in for an object with none of its keys', () => {
  using store = openTemporary();
  const point = zodFields('point', z.object({ x: z.number(), y: z.number() }), {
    default: { x: 0, y: 0 },
  });
  isType<Equal<typeof point.hasDefault, true>>();
  assert.deepEqual(store.get(point), { x: 0, y: 0 });
  store.set(point.fields.x, 1);
  assert.throws(() => store.get(point), KeyCodingError);
});

test('the prefix, the separator and the storage of a field can be chosen', () => {
  using store = openTemporary();
  const counts = zodFields(
    '',
    z.object({ a: z.number(), b: z.object({ c: z.bigint(), d: z.array(z.string()) }) }),
    { separator: '/', storage: { a: Key.int32, b: { c: Key.uint64, d: Key.strings } } },
  );
  const stored = { a: 3, b: { c: 2n ** 63n, d: ['x'] } };
  store.set(counts, stored);
  assert.deepEqual([...store.keys].sort(), ['a', 'b/c', 'b/d']);
  assert.equal(store.getInt32('a'), 3);
  assert.equal(store.getUint64('b/c'), 2n ** 63n);
  assert.deepEqual(store.getStrings('b/d'), ['x']);
  assert.deepEqual(store.get(counts), stored);
  assert.throws(() => store.set(counts, { ...stored, a: 1.5 }), KeyCodingError);
  const batches: ChangeBatch[] = [];
  using _subscription = store.subscribeKey(counts, (batch) => batches.push(batch));
  store.set('other', 1);
  store.set(counts.fields.b.c, 1n);
  assert.deepEqual(batches.map((batch) => batch.keys), [['b/c']]);

  // @ts-expect-error A string cannot be stored as a number.
  zodFields('x', z.object({ a: z.string() }), { storage: { a: Key.int32 } });
});

test('an integer has to fit the type it is stored as', () => {
  using store = openTemporary();
  const Integers = z.object({ i32: z.number(), u32: z.number(), i64: z.bigint(), u64: z.bigint() });
  const integers = zodFields('n', Integers, {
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

test('nested objects may be missing', () => {
  using store = openTemporary();
  const Nested = z.object({
    id: z.string(),
    maybe: z.object({ a: z.number() }).optional(),
    nothing: z.object({ a: z.number() }).nullable(),
    filled: z.object({ a: z.number() }).default({ a: 1 }),
    either: z.object({ a: z.number() }).nullish(),
  });
  const nested = zodFields('n', Nested);
  store.set(nested, { id: 'x', nothing: null, filled: { a: 2 }, either: { a: 3 } });
  assert.deepEqual([...store.keys].sort(), ['n.either', 'n.filled.a', 'n.id']);
  assert.deepEqual(store.get(nested), { id: 'x', nothing: null, filled: { a: 2 }, either: { a: 3 } });
  store.remove('n.filled.a');
  assert.deepEqual(store.get(nested)?.filled, { a: 1 });
  store.set(nested.fields.maybe.a, 5);
  assert.deepEqual(store.get(nested)?.maybe, { a: 5 });
  isType<Equal<typeof nested.fields.either, MMKVKey<{ a: number } | null, false, true>>>();
});

test('unions, literals, codecs, lazy schemas and records choose a storage', () => {
  using store = openTemporary();
  type Tree = { children: Tree[] };
  const Tree: z.ZodType<Tree, Tree> = z.lazy(() => z.object({ children: z.array(Tree) }));
  const mixed = zodFields(
    'm',
    z.object({
      same: z.union([z.literal('a'), z.string().min(3)]),
      mixed: z.union([z.string(), z.number()]),
      level: z.literal([1, 2]),
      maybe: z.union([z.number(), z.null()]),
      record: z.record(z.string(), z.number()),
      flag: z.stringbool(),
      caught: z.string().catch('fallback'),
      tree: Tree,
      loose: z.looseObject({ a: z.number() }),
    }),
  );
  const stored = {
    same: 'abc',
    mixed: 'text',
    level: 2 as const,
    maybe: null,
    record: { a: 1 },
    flag: true,
    caught: 'c',
    tree: { children: [{ children: [] }] },
    loose: { a: 1, extra: 'kept' },
  };
  store.set(mixed, stored);
  assert.equal(store.getString('m.same'), 'abc');
  assert.equal(store.getString('m.mixed'), '"text"');
  assert.equal(store.getDouble('m.level'), 2);
  assert.equal(store.contains('m.maybe'), false);
  assert.equal(store.getString('m.record'), '{"a":1}');
  assert.equal(store.getString('m.flag'), 'true');
  assert.deepEqual(store.get(mixed), stored);
  store.remove('m.caught');
  assert.equal(store.get(mixed)?.caught, 'fallback');
});

test('schemas of zod/mini work', () => {
  using store = openTemporary();
  const point = zodFields('p', mini.object({ x: mini.number(), y: mini._default(mini.number(), 2) }));
  store.set(point, { x: 1, y: 3 });
  assert.deepEqual(store.get(point), { x: 1, y: 3 });
  store.remove(point.fields.y);
  assert.deepEqual(store.get(point), { x: 1, y: 2 });
  assert.throws(() => store.set(point.fields.x, 'no' as never), KeyCodingError);
});

test('a closed store turns every operation away', () => {
  const store = openTemporary();
  store.set(settings, value);
  store.close();
  assert.equal(store.set(settings, value), false);
  assert.equal(store.set(settings.fields.nickname, null), false);
  assert.equal(store.get(settings), undefined);
  assert.equal(store.remove(settings), false);
});

test('a read-only store says that nothing was written or removed', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mhkv-zod-'));
  try {
    const writable = open({ directory, mode: Mode.SINGLE_PROCESS });
    writable.set(settings, value);
    writable.close();
    using store = open({ directory, mode: Mode.SINGLE_PROCESS, readOnly: true });
    assert.deepEqual(store.get(settings), value);
    assert.equal(store.set(settings, value), false);
    assert.equal(store.set(settings.fields.nickname, null), false);
    assert.equal(store.remove(settings), false);
    assert.deepEqual(store.get(settings), value);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a schema that cannot be spread is turned away', () => {
  // @ts-expect-error A Date is not stored as it is, and needs a codec.
  zodFields('x', z.object({ at: z.date() }));
  // @ts-expect-error The names of the keys of a record are not known.
  assert.throws(() => zodFields('x', z.record(z.string(), z.string())), TypeError);
  // @ts-expect-error Neither are those that a loose object keeps.
  assert.throws(() => zodFields('x', z.looseObject({ a: z.string() })), TypeError);
  assert.throws(
    () => zodFields('x', z.object({ 'a.b': z.string(), a: z.object({ b: z.string() }) })),
    /one key/,
  );
  const Recursive = z.object({
    get child() {
      return Recursive.optional();
    },
  });
  assert.throws(() => zodFields('x', Recursive as never), /lazy/);
  // Unlike `zodFields`, a key for the whole object needs no plain types.
  zodKey('x', z.looseObject({ a: z.string() }));
});
