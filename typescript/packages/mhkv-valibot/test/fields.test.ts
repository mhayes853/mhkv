import assert from 'node:assert/strict';
import test from 'node:test';
import { Key, KeyCodingError, type MMKVKey } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import * as v from 'valibot';
import { valibotFields } from '../src/index.js';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const isType = <_T extends true>(): void => {};

const isoDate = v.pipe(
  v.string(),
  v.isoTimestamp(),
  v.transform((iso) => new Date(iso)),
);
const toIso = (date: Date): string => date.toISOString();

const Settings = v.object({
  theme: v.optional(v.picklist(['light', 'dark'])),
  fontSize: v.optional(v.pipe(v.number(), v.minValue(1)), 16),
  sync: v.object({ isEnabled: v.boolean(), at: v.nullable(isoDate) }),
  openedAt: isoDate,
  tags: v.array(v.string()),
  launches: v.bigint(),
  icon: v.exactOptional(v.instance(Uint8Array)),
  note: v.nullish(v.string()),
});
const settings = valibotFields('settings', Settings, {
  encode: { openedAt: toIso, sync: { at: toIso } },
});

const value: v.InferOutput<typeof Settings> = {
  theme: 'dark',
  fontSize: 14,
  sync: { isEnabled: true, at: new Date(5) },
  openedAt: new Date(7),
  tags: ['a'],
  launches: 3n,
  icon: new Uint8Array([1]),
  note: null,
};

test('each field is stored under its own key, in its own type', () => {
  using store = openTemporary();
  assert.equal(store.get(settings), undefined);
  assert.equal(store.set(settings, value), true);
  assert.equal(store.getString('settings.theme'), 'dark');
  assert.equal(store.getDouble('settings.fontSize'), 14);
  assert.equal(store.getBoolean('settings.sync.isEnabled'), true);
  assert.equal(store.getString('settings.sync.at'), '1970-01-01T00:00:00.005Z');
  assert.equal(store.getString('settings.openedAt'), '1970-01-01T00:00:00.007Z');
  assert.equal(store.getString('settings.tags'), '["a"]');
  assert.equal(store.getInt64('settings.launches'), 3n);
  assert.deepEqual(store.getBytes('settings.icon'), new Uint8Array([1]));
  assert.equal(store.getString('settings.note'), 'null');
  assert.deepEqual(store.get(settings), value);

  assert.equal(
    store.update(settings, (s) => s && { ...s, theme: 'light', sync: { ...s.sync, at: null } }),
    true,
  );
  assert.equal(store.contains('settings.sync.at'), false);
  assert.deepEqual(store.get(settings), {
    ...value,
    theme: 'light',
    sync: { isEnabled: true, at: null },
  });
  store.remove('settings.fontSize');
  assert.equal(store.get(settings)?.fontSize, 16);
});

test('each field has a key of its own, with its encoder', () => {
  using store = openTemporary();
  const { fields } = settings;
  assert.equal(store.get(fields.fontSize), 16);
  assert.equal(store.get(fields.icon), undefined);
  assert.equal(store.get(fields.sync.at), null);
  store.set(fields.sync.at, new Date(9));
  assert.equal(store.getString('settings.sync.at'), '1970-01-01T00:00:00.009Z');
  store.update(fields.sync.at, () => null);
  assert.equal(store.contains('settings.sync.at'), false);
  store.set(fields.openedAt, new Date(1));
  assert.deepEqual(store.get(fields.openedAt), new Date(1));

  isType<Equal<typeof fields.theme, MMKVKey<'light' | 'dark', false, true>>>();
  isType<Equal<typeof fields.fontSize, MMKVKey<number, true, true>>>();
  isType<Equal<typeof fields.icon, MMKVKey<Uint8Array<ArrayBuffer>, false, true>>>();
  isType<Equal<typeof fields.sync.at, MMKVKey<Date | null, true, true>>>();
  isType<Equal<typeof fields.note, MMKVKey<string | null, false, true>>>();
});

test('nothing is written unless every field can be read again', () => {
  using store = openTemporary();
  store.set(settings, value);
  assert.throws(
    () => store.set(settings, { ...value, theme: 'light', fontSize: 0 }),
    (error: unknown) =>
      error instanceof KeyCodingError &&
      error.operation === 'encode' &&
      error.cause instanceof v.ValiError &&
      v.getDotPath(error.cause.issues[0]) === 'fontSize',
  );
  assert.throws(() => store.set(settings.fields.fontSize, 0), KeyCodingError);
  assert.deepEqual(store.get(settings), value);
  store.remove('settings.tags');
  assert.throws(() => store.get(settings), KeyCodingError);
});

test('rules between fields are checked for the whole object only', () => {
  using store = openTemporary();
  const Range = v.pipe(
    v.strictObject({ min: v.number(), max: v.number() }),
    v.check(({ min, max }) => min <= max, 'min is above max'),
  );
  const range = valibotFields('range', Range, { default: { min: 0, max: 1 } });
  assert.deepEqual(store.get(range), { min: 0, max: 1 });
  assert.throws(() => store.set(range, { min: 2, max: 1 }), KeyCodingError);
  store.set(range, { min: 2, max: 3 });
  store.set(range.fields.max, 1);
  assert.throws(() => store.get(range), /min is above max/);
});

test('nested objects, fallbacks and storage', () => {
  using store = openTemporary();
  const nested = valibotFields(
    'n',
    v.object({
      count: v.number(),
      maybe: v.optional(v.object({ a: v.number() })),
      nothing: v.nullable(v.object({ a: v.number() })),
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
    nothing: null,
    caught: 'c',
    defined: undefined,
    mixed: 2,
    moved: [4] as const,
  };
  store.set(nested, stored);
  assert.equal(store.getInt32('n.count'), 1);
  assert.equal(store.getString('n.moved'), '{"x":4}');
  assert.deepEqual(store.get(nested), stored);
  store.remove('n.caught');
  assert.equal(store.get(nested)?.caught, 'fallback');
  store.set(nested.fields.maybe.a, 3);
  assert.deepEqual(store.get(nested)?.maybe, { a: 3 });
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
  assert.throws(() => valibotFields('x', Moved), TypeError);
  // @ts-expect-error A loose object keeps fields whose keys are not known.
  assert.throws(() => valibotFields('x', v.looseObject({ x: v.number() })), TypeError);
});
