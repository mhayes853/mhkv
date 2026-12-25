import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect, Exit, Option, Schema, SchemaTransformation, Stream } from 'effect';
import { Key, KeyCodingError, type MMKVKey } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import { CodingError, fromStore, schemaFields } from '../src/index.js';

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const isType = <_T extends true>(): void => {};

class Settings extends Schema.Class<Settings>('Settings')({
  theme: Schema.optionalKey(Schema.Literals(['light', 'dark'])),
  fontSize: Schema.Number.check(Schema.isGreaterThan(0)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(16)),
  ),
  sync: Schema.Struct({ isEnabled: Schema.Boolean, at: Schema.NullOr(Schema.Date) }),
  openedAt: Schema.Date,
  tags: Schema.Array(Schema.String),
  scores: Schema.ReadonlyMap(Schema.String, Schema.Number),
  launches: Schema.BigInt,
  icon: Schema.optional(Schema.Uint8Array),
  nickname: Schema.OptionFromNullOr(Schema.String),
  note: Schema.optionalKey(Schema.NullOr(Schema.Date)),
}) {}
const settings = schemaFields('settings', Settings);

const value = new Settings({
  theme: 'dark',
  fontSize: 14,
  sync: { isEnabled: true, at: new Date(5) },
  openedAt: new Date(7),
  tags: ['a'],
  scores: new Map([['a', 1]]),
  launches: 3n,
  icon: new Uint8Array([1]),
  nickname: Option.some('blob'),
  note: null,
});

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
  assert.equal(store.getString('settings.scores'), '[["a",1]]');
  assert.equal(store.getInt64('settings.launches'), 3n);
  assert.deepEqual(store.getBytes('settings.icon'), new Uint8Array([1]));
  assert.equal(store.getString('settings.nickname'), 'blob');
  assert.equal(store.getString('settings.note'), 'null');
  const read = store.get(settings);
  assert.ok(read instanceof Settings);
  assert.deepEqual(read, value);

  store.remove('settings.fontSize');
  store.remove('settings.nickname');
  store.remove('settings.note');
  assert.equal(store.get(settings)?.fontSize, 16);
  assert.deepEqual(store.get(settings)?.nickname, Option.none());
  assert.equal('note' in (store.get(settings) ?? {}), false);
});

test('each field has a key of its own', () => {
  using store = openTemporary();
  const { fields } = settings;
  assert.equal(store.get(fields.theme), undefined);
  assert.equal(store.get(fields.fontSize), 16);
  assert.equal(store.get(fields.sync.at), null);
  assert.deepEqual(store.get(fields.nickname), Option.none());
  store.set(fields.nickname, Option.some('a'));
  assert.equal(store.getString('settings.nickname'), 'a');
  store.set(fields.nickname, Option.none());
  assert.equal(store.contains('settings.nickname'), false);
  store.set(fields.openedAt, new Date(1));
  assert.deepEqual(store.get(fields.openedAt), new Date(1));
  assert.throws(() => store.set(fields.fontSize, 0), KeyCodingError);

  isType<Equal<typeof fields.theme, MMKVKey<'light' | 'dark', false, true>>>();
  isType<Equal<typeof fields.fontSize, MMKVKey<number, true, true>>>();
  isType<Equal<typeof fields.sync.at, MMKVKey<Date | null, true, true>>>();
  isType<Equal<typeof fields.nickname, MMKVKey<Option.Option<string>, true, true>>>();
  isType<Equal<typeof fields.icon, MMKVKey<Uint8Array<ArrayBufferLike>, false, true>>>();
  isType<Equal<typeof fields.note, MMKVKey<Date | null, false, true>>>();
});

test('an EffectStore reads and writes objects and their fields', async () => {
  using store = openTemporary();
  const preferences = fromStore(store);
  await Effect.runPromise(
    Effect.gen(function* () {
      assert.deepEqual(yield* preferences.get(settings), Option.none());
      yield* preferences.set(settings, value);
      assert.deepEqual(yield* preferences.get(settings), Option.some(value));
      yield* preferences.set(settings.fields.fontSize, 18);
      yield* preferences.update(settings.fields.sync.isEnabled, Option.map((isOn) => !isOn));
      const changed = Option.getOrThrow(yield* preferences.get(settings));
      assert.equal(changed.fontSize, 18);
      assert.equal(changed.sync.isEnabled, false);

      const [latest] = yield* Stream.runCollect(Stream.take(preferences.values(settings), 1));
      assert.deepEqual(latest, Option.some(changed));

      store.remove('settings.tags');
      const failure = yield* Effect.flip(preferences.get(settings));
      assert.ok(failure instanceof CodingError);
      assert.equal(failure.key, 'settings');
      assert.equal(yield* preferences.has(settings), true);
      assert.equal(yield* preferences.remove(settings), true);
      assert.equal(store.count, 0);
      const rejected = yield* Effect.exit(
        preferences.set(settings.fields.launches, 2n ** 64n),
      );
      assert.ok(Exit.isFailure(rejected));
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
  assert.equal(store.getDouble('s.point.left'), 1);
  assert.equal(store.getString('s.swapped.b'), 'A');
  assert.deepEqual(store.get(shapes), stored);
  store.set(shapes.fields.point.x, 4);
  assert.equal(store.getDouble('s.point.left'), 4);
  assert.equal(store.get(shapes.fields.swapped.a), 'A');
  assert.equal(store.get(shapes)?.point.x, 4);
});

test('nested objects, defaults and storage', () => {
  using store = openTemporary();
  const Inner = Schema.Struct({ a: Schema.Number });
  const nested = schemaFields(
    'n',
    Schema.Struct({
      count: Schema.Number,
      nothing: Schema.NullOr(Inner),
      filled: Inner.pipe(Schema.withDecodingDefaultKey(Effect.succeed({ a: 1 }))),
      defined: Schema.UndefinedOr(Schema.String),
      mixed: Schema.Union([Schema.String, Schema.Number]),
      record: Schema.Record(Schema.String, Schema.Number),
      either: Schema.optional(Schema.NullOr(Inner)),
    }),
    {
      default: {
        count: 0,
        nothing: null,
        filled: { a: 0 },
        defined: undefined,
        mixed: '',
        record: {},
      },
      storage: { count: Key.int32 },
    },
  );
  assert.equal(store.get(nested).count, 0);
  const stored = {
    count: 5,
    nothing: null,
    filled: { a: 2 },
    defined: undefined,
    mixed: 'text',
    record: { z: NaN },
    either: { a: 3 },
  };
  store.set(nested, stored);
  assert.equal(store.getInt32('n.count'), 5);
  assert.equal(store.getString('n.either'), '{"a":3}');
  assert.deepEqual(store.get(nested), stored);
  store.remove('n.filled.a');
  assert.deepEqual(store.get(nested).filled, { a: 1 });
});

test('a schema that cannot be spread is turned away', () => {
  // @ts-expect-error A record has no fields that are known.
  assert.throws(() => schemaFields('x', Schema.Record(Schema.String, Schema.Number)), TypeError);
  const Sum = Schema.Struct({ a: Schema.Number, b: Schema.Number }).pipe(
    Schema.decodeTo(
      Schema.Struct({ sum: Schema.Number }),
      SchemaTransformation.transform({
        decode: ({ a, b }) => ({ sum: a + b }),
        encode: ({ sum }) => ({ a: sum, b: 0 }),
      }),
    ),
  );
  assert.throws(() => schemaFields('x', Sum), /renames fields/);
});
