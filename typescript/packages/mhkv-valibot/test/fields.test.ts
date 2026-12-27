import { Key } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import * as v from 'valibot';
import { expect, test } from 'vitest';
import { codingError } from '../../../test-support/coding-error.js';
import { testFieldsAdapter } from '../../../test-support/fields-adapter.js';
import { valibotFields } from '../src/index.js';

const isoDate = v.pipe(
  v.string(),
  v.isoTimestamp(),
  v.transform((iso) => new Date(iso)),
);
const toIso = (date: Date): string => date.toISOString();
const Inner = v.object({ a: v.number() });

testFieldsAdapter(
  valibotFields(
    'settings',
    v.object({
      theme: v.optional(v.picklist(['light', 'dark'])),
      fontSize: v.optional(v.pipe(v.number(), v.minValue(1)), 16),
      sync: v.object({ isEnabled: v.boolean(), at: v.nullable(isoDate) }),
      openedAt: isoDate,
      tags: v.array(v.string()),
      launches: v.bigint(),
      icon: v.exactOptional(v.instance(Uint8Array)),
      nickname: v.nullable(v.string()),
      note: v.nullish(v.string()),
      maybe: v.optional(Inner),
      nothing: v.nullable(Inner),
      either: v.nullish(Inner),
    }),
    { encode: { openedAt: toIso, sync: { at: toIso } } },
  ),
);

test('an error has the ValiError, with the path to the field', () => {
  using store = openTemporary();
  const point = valibotFields('point', v.object({ x: v.pipe(v.number(), v.minValue(1)) }));
  const at = [expect.objectContaining({ key: 'x' })];
  const cause = expect.objectContaining({ issues: [expect.objectContaining({ path: at })] });
  expect(() => store.set(point, { x: 0 })).toThrow(codingError({ cause }));
  expect(() => store.set(point.fields.x, 0)).toThrow(codingError({ cause }));
  // @ts-expect-error The key of a field takes only what the field does.
  expect(() => store.set(point.fields.x, 'no')).toThrow(codingError());
});

test('rules between fields are checked for the whole object only', () => {
  using store = openTemporary();
  const Range = v.pipe(
    v.strictObject({ min: v.number(), max: v.number() }),
    v.check(({ min, max }) => min <= max, 'min is above max'),
  );
  const range = valibotFields('range', Range, { default: { min: 0, max: 1 } });
  expect(store.get(range)).toStrictEqual({ min: 0, max: 1 });
  expect(() => store.set(range, { min: 2, max: 1 })).toThrow(codingError());
  store.set(range, { min: 2, max: 3 });
  store.set(range.fields.max, 1);
  expect(() => store.get(range)).toThrow(/min is above max/);
});

test('fallbacks, undefined, unions and transformed objects choose a storage', () => {
  using store = openTemporary();
  const nested = valibotFields(
    'n',
    v.object({
      count: v.number(),
      caught: v.fallback(v.string(), 'fallback'),
      defined: v.undefinedable(v.string()),
      mixed: v.union([v.string(), v.number()]),
      moved: v.pipe(
        v.object({ x: v.number() }),
        v.transform(({ x }) => [x] as const),
      ),
    }),
    { storage: { count: Key.int32 }, encode: { moved: ([x]) => ({ x }) } },
  );
  const stored = {
    count: 1,
    caught: 'c',
    defined: undefined,
    mixed: 2,
    moved: [4] as const,
  };
  store.set(nested, stored);
  expect(store.getInt32('n.count')).toBe(1);
  expect(store.getString('n.moved')).toBe('{"x":4}');
  expect(store.get(nested)).toStrictEqual(stored);
  store.remove('n.caught');
  expect(store.get(nested)?.caught).toBe('fallback');
});

test('the types turn away what cannot be stored', () => {
  // @ts-expect-error `openedAt` needs an encoder.
  valibotFields('x', v.object({ openedAt: isoDate }));
  // @ts-expect-error So does it in a nested object.
  valibotFields('x', v.object({ sync: v.object({ at: isoDate }) }), { encode: {} });
  // @ts-expect-error A Date is not stored as it is.
  valibotFields('x', v.object({ at: v.date() }));
  const Moved = v.pipe(
    v.object({ x: v.number() }),
    v.transform(({ x }) => x),
  );
  // @ts-expect-error The output of a transformed object has no fields.
  expect(() => valibotFields('x', Moved)).toThrow(TypeError);
  // @ts-expect-error A loose object keeps fields whose keys are not known.
  expect(() => valibotFields('x', v.looseObject({ x: v.number() }))).toThrow(TypeError);
});
