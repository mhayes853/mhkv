import { Effect, Exit, Option, Schema, SchemaTransformation, Stream } from 'effect';
import { Key, type MMKVKey } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import { expect, test } from 'vitest';
import { codingError } from '../../../test-support/coding-error.js';
import { testFieldsAdapter } from '../../../test-support/fields-adapter.js';
import { CodingError, fromStore, schemaFields } from '../src/index.js';

const Inner = Schema.Struct({ a: Schema.Number });
const FontSize = Schema.Number.check(Schema.isGreaterThan(0)).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(16)),
);

testFieldsAdapter(
  schemaFields(
    'settings',
    Schema.Struct({
      theme: Schema.optionalKey(Schema.Literals(['light', 'dark'])),
      fontSize: FontSize,
      sync: Schema.Struct({ isEnabled: Schema.Boolean, at: Schema.NullOr(Schema.Date) }),
      openedAt: Schema.Date,
      tags: Schema.mutable(Schema.Array(Schema.String)),
      launches: Schema.BigInt,
      icon: Schema.optional(Schema.Uint8Array),
      nickname: Schema.NullOr(Schema.String),
      note: Schema.optionalKey(Schema.NullOr(Schema.String)),
      maybe: Schema.optionalKey(Inner),
      nothing: Schema.NullOr(Inner),
      either: Schema.optionalKey(Schema.NullOr(Inner)),
    }),
  ),
);

class Settings extends Schema.Class<Settings>('Settings')({
  fontSize: FontSize,
  sync: Schema.Struct({ isEnabled: Schema.Boolean }),
  tags: Schema.Array(Schema.String),
  scores: Schema.ReadonlyMap(Schema.String, Schema.Number),
  launches: Schema.BigInt,
  nickname: Schema.OptionFromNullOr(Schema.String),
  editedAt: Schema.optionalKey(Schema.NullOr(Schema.Date)),
}) {}
const settings = schemaFields('settings', Settings);

const value = new Settings({
  fontSize: 14,
  sync: { isEnabled: true },
  tags: ['a'],
  scores: new Map([['a', 1]]),
  launches: 3n,
  nickname: Option.some('blob'),
  editedAt: new Date(5),
});

test('a class is read as an instance, with a Map and an Option', () => {
  using store = openTemporary();
  expect(store.set(settings, value)).toBe(true);
  expect(store.getString('settings.scores')).toBe('[["a",1]]');
  expect(store.getString('settings.nickname')).toBe('blob');
  expect(store.getString('settings.editedAt')).toBe('"1970-01-01T00:00:00.005Z"');
  const read = store.get(settings);
  expect(read).toBeInstanceOf(Settings);
  expect(read).toStrictEqual(value);

  // @ts-expect-error The key of a field takes only what the field does.
  expect(() => store.set(settings.fields.fontSize, 'no')).toThrow(codingError());
  const { nickname } = settings.fields;
  nickname satisfies MMKVKey<Option.Option<string>, true, true>;
  store.set(nickname, Option.none());
  expect(store.contains('settings.nickname')).toBe(false);
  expect(store.get(nickname)).toStrictEqual(Option.none());
  expect(store.get(settings)?.nickname).toStrictEqual(Option.none());
});

test('an EffectStore reads and writes objects and their fields', async () => {
  using store = openTemporary();
  const preferences = fromStore(store);
  await Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* preferences.get(settings)).toStrictEqual(Option.none());
      yield* preferences.set(settings, value);
      expect(yield* preferences.get(settings)).toStrictEqual(Option.some(value));
      yield* preferences.set(settings.fields.fontSize, 18);
      yield* preferences.update(settings.fields.sync.isEnabled, Option.map((isOn) => !isOn));
      const changed = Option.getOrThrow(yield* preferences.get(settings));
      expect(changed.fontSize).toBe(18);
      expect(changed.sync.isEnabled).toBe(false);

      const [latest] = yield* Stream.runCollect(Stream.take(preferences.values(settings), 1));
      expect(latest).toStrictEqual(Option.some(changed));

      store.remove('settings.tags');
      const failure = yield* Effect.flip(preferences.get(settings));
      expect(failure).toBeInstanceOf(CodingError);
      expect(failure.key).toBe('settings');
      expect(yield* preferences.has(settings)).toBe(true);
      expect(yield* preferences.remove(settings)).toBe(true);
      expect(store.count).toBe(0);
      const rejected = yield* Effect.exit(
        preferences.set(settings.fields.launches, 2n ** 64n),
      );
      expect(Exit.isFailure(rejected)).toBe(true);
    }),
  );
});

test('renamed fields are stored under their encoded names', () => {
  using store = openTemporary();
  const Point = Schema.Struct({ x: Schema.Number, y: Schema.Date }).pipe(
    Schema.encodeKeys({ x: 'left' }),
  );
  const shapes = schemaFields(
    's',
    Schema.Struct({ point: Point, swapped: Schema.optionalKey(Schema.Struct({ a: Schema.String, b: Schema.String }).pipe(Schema.encodeKeys({ a: 'b', b: 'a' }))) }),
  );
  const stored = { point: { x: 1, y: new Date(3) }, swapped: { a: 'A', b: 'B' } };
  store.set(shapes, stored);
  expect(store.getDouble('s.point.left')).toBe(1);
  expect(store.getString('s.swapped.b')).toBe('A');
  expect(store.get(shapes)).toStrictEqual(stored);
  store.set(shapes.fields.point.x, 4);
  expect(store.getDouble('s.point.left')).toBe(4);
  expect(store.get(shapes.fields.swapped.a)).toBe('A');
  expect(store.get(shapes)?.point.x).toBe(4);
});

test('defaults, undefined, unions and records choose a storage', () => {
  using store = openTemporary();
  const nested = schemaFields(
    'n',
    Schema.Struct({
      count: Schema.Number,
      filled: Inner.pipe(Schema.withDecodingDefaultKey(Effect.succeed({ a: 1 }))),
      defined: Schema.UndefinedOr(Schema.String),
      mixed: Schema.Union([Schema.String, Schema.Number]),
      record: Schema.Record(Schema.String, Schema.Number),
    }),
    {
      default: {
        count: 0,
        filled: { a: 0 },
        defined: undefined,
        mixed: '',
        record: {},
      },
      storage: { count: Key.int32 },
    },
  );
  expect(store.get(nested).count).toBe(0);
  const stored = {
    count: 5,
    filled: { a: 2 },
    defined: undefined,
    mixed: 'text',
    record: { z: NaN },
  };
  store.set(nested, stored);
  expect(store.getInt32('n.count')).toBe(5);
  expect(store.get(nested)).toStrictEqual(stored);
  store.remove('n.filled.a');
  expect(store.get(nested).filled).toStrictEqual({ a: 1 });
});

test('a schema that cannot be spread is turned away', () => {
  // @ts-expect-error A record has no fields that are known.
  expect(() => schemaFields('x', Schema.Record(Schema.String, Schema.Number))).toThrow(TypeError);
  const Sum = Schema.Struct({ a: Schema.Number, b: Schema.Number }).pipe(
    Schema.decodeTo(
      Schema.Struct({ sum: Schema.Number }),
      SchemaTransformation.transform({
        decode: ({ a, b }) => ({ sum: a + b }),
        encode: ({ sum }) => ({ a: sum, b: 0 }),
      }),
    ),
  );
  expect(() => schemaFields('x', Sum)).toThrow(/renames fields/);
});
