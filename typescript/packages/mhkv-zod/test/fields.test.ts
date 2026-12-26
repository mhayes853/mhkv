import assert from 'node:assert/strict';
import test from 'node:test';
import { Key, KeyCodingError } from 'mhkv-core';
import { testFieldsAdapter } from 'mhkv-schema-tests';
import { openTemporary } from 'node-mhkv';
import * as z from 'zod';
import * as mini from 'zod/mini';
import { zodFields, zodKey } from '../src/index.js';

const isoDate = z.codec(z.iso.datetime(), z.date(), {
  decode: (iso) => new Date(iso),
  encode: (date) => date.toISOString(),
});
const Inner = z.object({ a: z.number() });

testFieldsAdapter(
  zodFields(
    'settings',
    z.object({
      theme: z.enum(['light', 'dark']).optional(),
      fontSize: z.number().min(1).default(16),
      sync: z.object({ isEnabled: z.boolean(), at: isoDate.nullable() }),
      openedAt: isoDate,
      tags: z.array(z.string()),
      launches: z.bigint(),
      icon: z.instanceof(Uint8Array).optional(),
      nickname: z.string().nullable(),
      note: z.string().nullish(),
      maybe: Inner.optional(),
      nothing: Inner.nullable(),
      either: Inner.nullish(),
    }),
  ),
);

test('an error has the ZodError, with the path to the field', () => {
  using store = openTemporary();
  const point = zodFields('point', z.object({ x: z.number().min(1) }));
  const isZodError = (error: unknown) => {
    assert.ok(error instanceof KeyCodingError);
    assert.ok(error.cause instanceof z.ZodError);
    assert.deepEqual(error.cause.issues[0]?.path, ['x']);
    return true;
  };
  assert.throws(() => store.set(point, { x: 0 }), isZodError);
  assert.throws(() => store.set(point.fields.x, 0), isZodError);
  // @ts-expect-error The key of a field takes only what the field does.
  assert.throws(() => store.set(point.fields.x, 'no'), KeyCodingError);
});

test('the default of a nested object fills it in', () => {
  using store = openTemporary();
  const nested = zodFields('n', z.object({ id: z.string(), filled: Inner.default({ a: 1 }) }));
  store.set(nested, { id: 'x', filled: { a: 2 } });
  assert.equal(store.getDouble('n.filled.a'), 2);
  store.remove('n.filled.a');
  assert.deepEqual(store.get(nested), { id: 'x', filled: { a: 1 } });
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

test('a schema that cannot be spread is turned away', () => {
  zodFields('x', z.object({ a: z.number() }), { storage: { a: Key.int32 } });
  // @ts-expect-error A string cannot be stored as a number.
  zodFields('x', z.object({ a: z.string() }), { storage: { a: Key.int32 } });
  // @ts-expect-error A Date is not stored as it is, and needs a codec.
  zodFields('x', z.object({ at: z.date() }));
  // @ts-expect-error The names of the keys of a record are not known.
  assert.throws(() => zodFields('x', z.record(z.string(), z.string())), TypeError);
  // @ts-expect-error Neither are those that a loose object keeps.
  assert.throws(() => zodFields('x', z.looseObject({ a: z.string() })), TypeError);
  const Recursive = z.object({
    get child() {
      return Recursive.optional();
    },
  });
  assert.throws(() => zodFields('x', Recursive as never), /lazy/);
  // Unlike `zodFields`, a key for the whole object needs no plain types.
  zodKey('x', z.looseObject({ a: z.string() }));
});
