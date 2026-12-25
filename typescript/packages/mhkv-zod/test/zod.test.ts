import assert from 'node:assert/strict';
import test from 'node:test';
import { Key, KeyCodingError } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import * as z from 'zod';
import * as mini from 'zod/mini';
import { zodKey } from '../src/index.js';

const epochDate = z.codec(z.number(), z.date(), {
  decode: (ms) => new Date(ms),
  encode: (date) => date.getTime(),
});

function codingErrorFrom(body: () => unknown): KeyCodingError {
  try {
    body();
  } catch (error) {
    assert.ok(error instanceof KeyCodingError, String(error));
    return error;
  }
  throw new assert.AssertionError({ message: 'expected a KeyCodingError' });
}

test('a schema with a codec is stored as its input', () => {
  using store = openTemporary();
  const settings = zodKey(
    'settings',
    z.object({
      fontSize: z.number().min(1).default(14),
      openedAt: epochDate,
      note: z.string().optional(),
    }),
    { default: { fontSize: 14, openedAt: new Date(0) } },
  );

  assert.deepEqual(store.get(settings), { fontSize: 14, openedAt: new Date(0) });
  assert.equal(store.set(settings, { fontSize: 20, openedAt: new Date(5) }), true);
  assert.equal(store.getString('settings'), '{"fontSize":20,"openedAt":5}');
  assert.equal(store.update(settings, (s) => ({ ...s, note: 'hi' })), true);
  assert.deepEqual(store.get(settings), { fontSize: 20, openedAt: new Date(5), note: 'hi' });

  // A value from before `fontSize` was added gets the default of the field.
  store.setString('settings', '{"openedAt":7}');
  assert.equal(store.get(settings).fontSize, 14);
});

test('an invalid value is not stored, and does not read as the default', () => {
  using store = openTemporary();
  const count = zodKey('count', z.number().min(0), { default: 0 });
  store.set(count, 3);

  // JSON stores NaN as `null`, which the schema would not read.
  codingErrorFrom(() => store.set(zodKey('nan', z.nan()), NaN));
  assert.equal(store.contains('nan'), false);
  codingErrorFrom(() => store.set(zodKey(Key.int32('n'), z.number()), 2 ** 31));
  assert.equal(store.contains('n'), false);

  const encodeError = codingErrorFrom(() => store.set(count, -1));
  assert.equal(encodeError.operation, 'encode');
  assert.ok(encodeError.cause instanceof z.ZodError);
  codingErrorFrom(() => store.set(count, Infinity));
  assert.equal(store.get(count), 3);

  store.setString('count', '-1');
  const decodeError = codingErrorFrom(() => store.get(count));
  assert.equal(decodeError.operation, 'decode');
  assert.equal(decodeError.key, 'count');
  assert.ok(decodeError.cause instanceof z.ZodError);
});

test('a plain key stores its own type, which other readers see', () => {
  using store = openTemporary();
  const theme = zodKey(Key.string('theme'), z.enum(['light', 'dark']), { default: 'light' });
  assert.equal(store.get(theme), 'light');
  assert.equal(store.set(theme, 'dark'), true);
  assert.equal(store.getString('theme'), 'dark');
  store.setString('theme', 'pink');
  codingErrorFrom(() => store.get(theme));

  const createdAt = zodKey(Key.double('createdAt'), epochDate);
  assert.equal(store.set(createdAt, new Date(5)), true);
  assert.equal(store.getDouble('createdAt'), 5);

  const id = zodKey(Key.int64('id'), z.bigint().positive());
  assert.equal(store.set(id, 9007199254740993n), true);
  assert.equal(store.get(id), 9007199254740993n);

  const digest = zodKey(Key.bytes('digest'), z.instanceof(Uint8Array));
  assert.equal(store.set(digest, new Uint8Array([1, 2])), true);
  assert.deepEqual(store.get(digest), new Uint8Array([1, 2]));

  const tags = zodKey(Key.strings('tags'), z.array(z.string().min(1)));
  assert.equal(store.set(tags, ['a', 'b']), true);
  assert.deepEqual(store.getStrings('tags'), ['a', 'b']);
});

test('schemas of zod/mini work', () => {
  using store = openTemporary();
  const point = zodKey('point', mini.object({ x: mini.number() }));
  assert.equal(store.set(point, { x: 1 }), true);
  assert.deepEqual(store.get(point), { x: 1 });
  const error = codingErrorFrom(() => store.set(point, { x: 'no' } as never));
  assert.ok(error.cause instanceof z.core.$ZodError);
});

test('listeners are given the values and the failures of a schema key', () => {
  using store = openTemporary();
  const count = zodKey('count', z.number(), { default: 0 });
  const seen: unknown[] = [];
  using _ = store.subscribeValue(count, (result) => {
    seen.push(result.ok ? result.value : result.error instanceof KeyCodingError);
  });
  store.set(count, 2);
  store.setString('count', '"no"');
  assert.deepEqual(seen, [0, 2, true]);
});

test('schemas that cannot be used say so', () => {
  using store = openTemporary();
  const length = zodKey('length', z.string().transform((s) => s.length));
  assert.match(codingErrorFrom(() => store.set(length, 5)).message, /transform/);
  const unique = zodKey('unique', z.string().refine(async () => true));
  codingErrorFrom(() => store.set(unique, 'a'));
  assert.equal(store.count, 0);

  // @ts-expect-error JSON does not hold a Date.
  zodKey('at', z.object({ at: z.date() }));
  // @ts-expect-error JSON does not hold a Map.
  zodKey('map', z.map(z.string(), z.number()));
  // @ts-expect-error A number cannot be stored in a string key.
  zodKey(Key.string('n'), z.number());
  // @ts-expect-error The default is an output of the schema.
  zodKey('n', z.number(), { default: 'zero' });
  // @ts-expect-error A Date is not what the schema reads, and only `zodKey` runs it backwards.
  Key.json('at', { schema: epochDate });
});

test('Key.json takes a schema as it is when nothing is transformed', () => {
  using store = openTemporary();
  interface Node {
    readonly name: string;
    readonly children: readonly Node[];
    readonly extra?: unknown;
  }
  const node: z.ZodType<Node, Node> = z.object({
    name: z.string(),
    get children() {
      return z.array(node);
    },
    extra: z.unknown().optional(),
  });
  const viaZod = zodKey('node', node);
  const viaStandardSchema = Key.json('node', { schema: node });
  const value: Node = { name: 'a', children: [{ name: 'b', children: [] }] };
  assert.equal(store.set(viaZod, value), true);
  assert.deepEqual(store.get(viaStandardSchema), value);
  codingErrorFrom(() => store.set(viaStandardSchema, { name: 1 } as never));
});
