import { Key } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import { expect, test } from 'vitest';
import * as z from 'zod';
import * as mini from 'zod/mini';
import { codingError } from '../../../test-support/coding-error.js';
import { zodKey } from '../src/index.js';

const epochDate = z.codec(z.number(), z.date(), {
  decode: (ms) => new Date(ms),
  encode: (date) => date.getTime(),
});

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

  expect(store.get(settings)).toStrictEqual({ fontSize: 14, openedAt: new Date(0) });
  expect(store.set(settings, { fontSize: 20, openedAt: new Date(5) })).toBe(true);
  expect(store.getString('settings')).toBe('{"fontSize":20,"openedAt":5}');
  expect(store.update(settings, (s) => ({ ...s, note: 'hi' }))).toBe(true);
  expect(store.get(settings)).toStrictEqual({ fontSize: 20, openedAt: new Date(5), note: 'hi' });

  // A value from before `fontSize` was added gets the default of the field.
  store.setString('settings', '{"openedAt":7}');
  expect(store.get(settings).fontSize).toBe(14);
});

test('an invalid value is turned away with the ZodError', () => {
  using store = openTemporary();
  const count = zodKey('count', z.number().min(0));
  const zodError = expect.any(z.ZodError);
  expect(() => store.set(count, -1)).toThrow(codingError({ operation: 'encode', cause: zodError }));
  store.setString('count', '-1');
  expect(() => store.get(count)).toThrow(codingError({ operation: 'decode', cause: zodError }));
});

test('a plain key stores its own type, which other readers see', () => {
  using store = openTemporary();
  const theme = zodKey(Key.string('theme'), z.enum(['light', 'dark']), { default: 'light' });
  expect(store.get(theme)).toBe('light');
  expect(store.set(theme, 'dark')).toBe(true);
  expect(store.getString('theme')).toBe('dark');

  // The types of the other plain keys take what their schemas read.
  zodKey(Key.double('createdAt'), epochDate);
  zodKey(Key.int64('id'), z.bigint().positive());
  zodKey(Key.bytes('digest'), z.instanceof(Uint8Array));
  zodKey(Key.strings('tags'), z.array(z.string().min(1)));
});

test('schemas of zod/mini work', () => {
  using store = openTemporary();
  const point = zodKey('point', mini.object({ x: mini.number() }));
  expect(store.set(point, { x: 1 })).toBe(true);
  expect(store.get(point)).toStrictEqual({ x: 1 });
  expect(() => store.set(point, { x: 'no' } as never)).toThrow(
    codingError({ cause: expect.any(z.core.$ZodError) }),
  );
});

test('schemas that cannot be used say so', () => {
  using store = openTemporary();
  const length = zodKey('length', z.string().transform((s) => s.length));
  expect(() => store.set(length, 5)).toThrow(/transform/);
  const unique = zodKey('unique', z.string().refine(async () => true));
  expect(() => store.set(unique, 'a')).toThrow(codingError());
  expect(store.count).toBe(0);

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
  expect(store.set(viaZod, value)).toBe(true);
  expect(store.get(viaStandardSchema)).toStrictEqual(value);
  expect(() => store.set(viaStandardSchema, { name: 1 } as never)).toThrow(codingError());
});
