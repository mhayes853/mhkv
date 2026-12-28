import { Context, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import { createMHKV, Expiry, Key, Mode } from 'mhkv-core';
import * as mhkv from 'node-mhkv';
import { expect, test } from 'vitest';
import { codingError } from '../../../test-support/coding-error.js';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { toKeyValueStore } from '../src/KeyValueStore.js';
import * as Mhkv from '../src/index.js';

class Session extends Schema.Class<Session>('Session')({
  user: Schema.String,
  at: Schema.Date,
  scores: Schema.ReadonlyMap(Schema.String, Schema.Number),
}) {}

const sessionKey = Mhkv.schemaKey('session', Session);
const volumeKey = Mhkv.schemaKey(
  Key.double('volume'),
  Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  { default: 0.5 },
);

const blob = new Session({ user: 'blob', at: new Date(5), scores: new Map([['a', 1]]) });

test('a schema key works without Effect', () => {
  using store = mhkv.openTemporary();
  expect(store.set(sessionKey, blob)).toBe(true);
  const read = store.get(sessionKey);
  expect(read).toBeInstanceOf(Session);
  expect(read).toStrictEqual(blob);
  expect(store.getJSON('session')).toStrictEqual({
    user: 'blob',
    at: '1970-01-01T00:00:00.005Z',
    scores: [['a', 1]],
  });

  expect(store.get(volumeKey)).toBe(0.5);
  expect(store.set(volumeKey, 0.9)).toBe(true);
  expect(store.getDouble('volume')).toBe(0.9);
  expect(() => store.set(volumeKey, 9)).toThrow(codingError());
  store.setString('session', '{}');
  expect(() => store.get(sessionKey)).toThrow(codingError());

  // @ts-expect-error A string cannot be stored in a double key.
  Mhkv.schemaKey(Key.double('n'), Schema.String);
  // @ts-expect-error The default is a value of the schema's type.
  Mhkv.schemaKey('n', Schema.Number, { default: 'zero' });
});

test('a layer opens a store and closes it with its scope', async () => {
  const directory = temporaryDirectory();
  class Preferences extends Context.Service<Preferences, Mhkv.EffectStore>()('Preferences') {}
  const layer = Layer.effect(
    Preferences,
    Mhkv.open(mhkv, { directory, mode: Mode.SINGLE_PROCESS }),
  );

  const store = await Effect.runPromise(
    Effect.gen(function* () {
      const preferences = yield* Preferences;
      expect(yield* preferences.get(sessionKey)).toStrictEqual(Option.none());
      yield* preferences.set(sessionKey, blob, { expiry: Expiry.never() });
      expect(yield* preferences.get(sessionKey)).toStrictEqual(Option.some(blob));
      expect(yield* preferences.get(volumeKey)).toBe(0.5);

      yield* preferences.update(volumeKey, (volume) => volume / 2);
      expect(yield* preferences.get(volumeKey)).toBe(0.25);
      yield* preferences.update(
        sessionKey,
        Option.map((session) => new Session({ ...session, user: 'other' })),
      );
      expect(Option.getOrThrow(yield* preferences.get(sessionKey)).user).toBe('other');
      expect(yield* preferences.has(sessionKey)).toBe(true);
      yield* preferences.update(sessionKey, () => Option.none());
      expect(yield* preferences.has(sessionKey)).toBe(false);
      expect(yield* preferences.remove(sessionKey)).toBe(false);
      expect(yield* preferences.remove('volume')).toBe(true);

      expect(yield* preferences.withExclusiveLock((s) => s.count)).toBe(0);
      expect(preferences.store.isClosed).toBe(false);
      return preferences.store;
    }).pipe(Effect.provide(layer)),
  );
  expect(store.isClosed).toBe(true);
});

test('failures are tagged, and only the ones a key can have', async () => {
  const raw = mhkv.openTemporary();
  const store = Mhkv.fromStore(raw);

  // A key without a coding cannot fail to be read, which this type says.
  const plain: Effect.Effect<Option.Option<string>> = store.get(Key.string('name'));
  expect(Effect.runSync(plain)).toStrictEqual(Option.none());

  const encode = Effect.runSync(Effect.flip(store.set(volumeKey, 9)));
  expect(encode).toMatchObject({ _tag: 'MhkvCodingError', key: 'volume', operation: 'encode' });
  expect(Schema.isSchemaError(encode.cause)).toBe(true);

  raw.setDouble('volume', 9);
  const decode = Effect.runSync(
    store
      .get(volumeKey)
      .pipe(Effect.catchTag('MhkvCodingError', (error) => Effect.succeed(error.operation))),
  );
  expect(decode).toBe('decode');

  // What a function given to the store throws is a defect.
  const defect = Effect.runSyncExit(
    store.update(Key.string('name'), () => {
      throw new Error('mine');
    }),
  );
  expect(Exit.isFailure(defect) && Exit.hasDies(defect)).toBe(true);
  expect(Effect.runSync(store.withExclusiveLock(() => 1))).toBe(1);

  raw.close();
  const rejected = Effect.runSync(Effect.flip(store.set(volumeKey, 0.1)));
  expect(rejected._tag).toBe('MhkvWriteRejected');
  expect(Effect.runSync(Effect.flip(store.withExclusiveLock(() => 1)))._tag).toBe('MhkvLockUnavailable');
});

test('a store that cannot be opened fails with its status', async () => {
  const directory = temporaryDirectory();
  const options = { directory, mode: Mode.SINGLE_PROCESS } as const;
  const first = mhkv.open({ ...options, encryption: { cipher: 'aes128', key: 'one' } });
  first.setString('a', 'b');
  first.close();
  const error = await Effect.runPromise(
    Mhkv.open(mhkv, { ...options, encryption: { cipher: 'aes128', key: 'two' } }).pipe(
      Effect.scoped,
      Effect.flip,
    ),
  );
  expect(error).toBeInstanceOf(Mhkv.OpenError);
  expect(error.code).toBe('wrong-encryption-key');
});

test('streams follow a store, and give up their subscription when they end', async () => {
  let live = 0;
  const { raw } = mhkv;
  const counting = createMHKV(
    new Proxy(raw, {
      get(target, name) {
        const value = Reflect.get(target, name);
        if (name !== 'mhkv_store_subscribe' && name !== 'mhkv_store_subscribe_key') {
          return name === 'mhkv_subscription_cancel'
            ? (...args: unknown[]) => ((live -= 1), Reflect.apply(value, target, args))
            : value;
        }
        return (...args: unknown[]) => ((live += 1), Reflect.apply(value, target, args));
      },
    }),
  );
  const store = Mhkv.fromStore(counting.openTemporary());
  const until = (condition: () => boolean) =>
    Effect.gen(function* () {
      for (let i = 0; !condition(); i++) {
        if (i === 500) return yield* Effect.die(new Error('timed out'));
        yield* Effect.sleep(2);
      }
    });

  await Effect.runPromise(
    Effect.gen(function* () {
      const seen: number[] = [];
      const values = yield* store
        .values(volumeKey)
        .pipe(
          Stream.tap((volume) => Effect.sync(() => seen.push(volume))),
          Stream.take(2),
          Stream.runDrain,
          Effect.forkChild,
        );
      yield* until(() => seen.length === 1);
      expect(live).toBe(1);
      yield* store.set(volumeKey, 0.9);
      yield* Fiber.join(values);
      expect(seen).toStrictEqual([0.5, 0.9]);
      expect(live).toBe(0);

      const kinds: string[] = [];
      const changes = yield* store.changes.pipe(
        Stream.runForEach((batch) => Effect.sync(() => kinds.push(batch.kind))),
        Effect.forkChild,
      );
      yield* until(() => live === 1);
      yield* store.set(volumeKey, 0.1);
      yield* until(() => kinds.length === 1);
      expect(kinds).toStrictEqual(['local-keys']);
      yield* Fiber.interrupt(changes);
      expect(live).toBe(0);

      store.store.setDouble('volume', 9);
      const failure = yield* store.values(volumeKey).pipe(Stream.runDrain, Effect.flip);
      expect(failure._tag).toBe('MhkvCodingError');
      expect(live).toBe(0);

      const closing = yield* store.changes.pipe(Stream.runCollect, Effect.forkChild);
      yield* until(() => live === 1);
      store.store.close();
      const last = (yield* Fiber.join(closing)).at(-1);
      expect(last?.reason).toBe('closed');
    }),
  );
});

test('a store serves as a KeyValueStore', async () => {
  const store = mhkv.openTemporary();
  const kv = toKeyValueStore(store);
  await Effect.runPromise(
    Effect.gen(function* () {
      expect(yield* kv.get('a')).toBeUndefined();
      yield* kv.set('a', 'text');
      yield* kv.set('b', new Uint8Array([1, 255]));
      expect(yield* kv.get('a')).toBe('text');
      expect(store.getString('a')).toBe('text');
      expect(yield* kv.getUint8Array('b')).toStrictEqual(new Uint8Array([1, 255]));
      expect(yield* kv.modify('a', (text) => `${text}!`)).toBe('text!');
      expect(yield* kv.get('a')).toBe('text!');
      expect(yield* kv.modify('missing', () => 'no')).toBeUndefined();
      expect(yield* kv.has('missing')).toBe(false);
      expect(yield* kv.size).toBe(2);

      yield* kv.set('user:1', 'x');
      yield* kv.clearPrefix('user:');
      expect([...(yield* kv.keys)].sort()).toStrictEqual(['a', 'b']);

      const sessions = KeyValueStore.toSchemaStore(kv, Session);
      yield* sessions.set('session', blob);
      expect(yield* sessions.get('session')).toStrictEqual(Option.some(blob));

      yield* kv.remove('a');
      yield* kv.clear;
      expect(yield* kv.isEmpty).toBe(true);

      expect((yield* Effect.flip(kv.set('', 'x'))).method).toBe('set');
      store.close();
      for (const failing of [kv.set('a', 'x'), kv.remove('a'), kv.clear, kv.clearPrefix('a')]) {
        expect((yield* Effect.flip(failing))._tag).toBe('KeyValueStoreError');
      }
    }),
  );
});

test('update accepts literals in what the updater returns', async () => {
  using store = mhkv.openTemporary();
  const settings = Mhkv.schemaKey(
    'settings',
    Schema.Struct({ theme: Schema.Literals(['light', 'dark']), size: Schema.Number }),
  );
  const withDefault = Mhkv.schemaKey(
    'other',
    Schema.Struct({ theme: Schema.Literals(['light', 'dark']), size: Schema.Number }),
    { default: { theme: 'light', size: 1 } },
  );
  const { get, update } = Mhkv.fromStore(store);
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* update(withDefault, (s) => ({ ...s, theme: 'dark' }));
      expect(yield* get(withDefault)).toStrictEqual({ theme: 'dark', size: 1 });
      yield* update(settings, () => Option.some({ theme: 'light', size: 2 }));
      yield* update(settings, Option.map((s) => ({ ...s, theme: 'dark' })));
      expect(yield* get(settings)).toStrictEqual(Option.some({ theme: 'dark', size: 2 }));
      // @ts-expect-error 'blue' is not a theme.
      const rejected = update(withDefault, (s) => ({ ...s, theme: 'blue' }));
      expect(Exit.isFailure(yield* Effect.exit(rejected))).toBe(true);
    }),
  );
});
