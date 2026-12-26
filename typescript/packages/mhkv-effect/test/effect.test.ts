import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Context, Effect, Exit, Fiber, Layer, Option, Schema, Stream } from 'effect';
import { KeyValueStore } from 'effect/persistence';
import { createMHKV, Expiry, Key, KeyCodingError, Mode } from 'mhkv-core';
import * as mhkv from 'node-mhkv';
import * as Mhkv from '../src/index.js';
import { toKeyValueStore } from '../src/KeyValueStore.js';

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

function withDirectory<A>(body: (directory: string) => Promise<A>): Promise<A> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mhkv-effect-'));
  return body(directory).finally(() => fs.rmSync(directory, { recursive: true }));
}

test('a schema key works without Effect', () => {
  using store = mhkv.openTemporary();
  assert.equal(store.set(sessionKey, blob), true);
  const read = store.get(sessionKey);
  assert.ok(read instanceof Session);
  assert.deepEqual(read, blob);
  assert.deepEqual(store.getJSON('session'), {
    user: 'blob',
    at: '1970-01-01T00:00:00.005Z',
    scores: [['a', 1]],
  });

  assert.equal(store.get(volumeKey), 0.5);
  assert.equal(store.set(volumeKey, 0.9), true);
  assert.equal(store.getDouble('volume'), 0.9);
  assert.throws(() => store.set(volumeKey, 9), KeyCodingError);
  store.setString('session', '{}');
  assert.throws(() => store.get(sessionKey), KeyCodingError);

  // @ts-expect-error A string cannot be stored in a double key.
  Mhkv.schemaKey(Key.double('n'), Schema.String);
  // @ts-expect-error The default is a value of the schema's type.
  Mhkv.schemaKey('n', Schema.Number, { default: 'zero' });
});

test('a layer opens a store and closes it with its scope', () =>
  withDirectory(async (directory) => {
    class Preferences extends Context.Service<Preferences, Mhkv.EffectStore>()('Preferences') {}
    const layer = Layer.effect(
      Preferences,
      Mhkv.open(mhkv, { directory, mode: Mode.SINGLE_PROCESS }),
    );

    const store = await Effect.runPromise(
      Effect.gen(function* () {
        const preferences = yield* Preferences;
        assert.deepEqual(yield* preferences.get(sessionKey), Option.none());
        yield* preferences.set(sessionKey, blob, { expiry: Expiry.never() });
        assert.deepEqual(yield* preferences.get(sessionKey), Option.some(blob));
        assert.equal(yield* preferences.get(volumeKey), 0.5);

        yield* preferences.update(volumeKey, (volume) => volume / 2);
        assert.equal(yield* preferences.get(volumeKey), 0.25);
        yield* preferences.update(
          sessionKey,
          Option.map((session) => new Session({ ...session, user: 'other' })),
        );
        assert.equal(Option.getOrThrow(yield* preferences.get(sessionKey)).user, 'other');
        assert.equal(yield* preferences.has(sessionKey), true);
        yield* preferences.update(sessionKey, () => Option.none());
        assert.equal(yield* preferences.has(sessionKey), false);
        assert.equal(yield* preferences.remove(sessionKey), false);
        assert.equal(yield* preferences.remove('volume'), true);

        assert.equal(yield* preferences.withExclusiveLock((s) => s.count), 0);
        assert.equal(preferences.store.isClosed, false);
        return preferences.store;
      }).pipe(Effect.provide(layer)),
    );
    assert.equal(store.isClosed, true);
  }));

test('failures are tagged, and only the ones a key can have', async () => {
  const raw = mhkv.openTemporary();
  const store = Mhkv.fromStore(raw);

  // A key without a coding cannot fail to be read, which this type says.
  const plain: Effect.Effect<Option.Option<string>> = store.get(Key.string('name'));
  assert.deepEqual(Effect.runSync(plain), Option.none());

  const encode = Effect.runSync(Effect.flip(store.set(volumeKey, 9)));
  assert.ok(encode instanceof Mhkv.CodingError);
  assert.deepEqual([encode.key, encode.operation], ['volume', 'encode']);
  assert.ok(Schema.isSchemaError(encode.cause));

  raw.setDouble('volume', 9);
  const decode = Effect.runSync(
    store
      .get(volumeKey)
      .pipe(Effect.catchTag('MhkvCodingError', (error) => Effect.succeed(error.operation))),
  );
  assert.equal(decode, 'decode');

  // What a function given to the store throws is a defect.
  const defect = Effect.runSyncExit(
    store.update(Key.string('name'), () => {
      throw new Error('mine');
    }),
  );
  assert.ok(Exit.isFailure(defect) && Exit.hasDies(defect));
  assert.equal(Effect.runSync(store.withExclusiveLock(() => 1)), 1);

  raw.close();
  const rejected = Effect.runSync(Effect.flip(store.set(volumeKey, 0.1)));
  assert.equal(rejected._tag, 'MhkvWriteRejected');
  assert.equal(Effect.runSync(Effect.flip(store.withExclusiveLock(() => 1)))._tag, 'MhkvLockUnavailable');
});

test('a store that cannot be opened fails with its status', () =>
  withDirectory(async (directory) => {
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
    assert.ok(error instanceof Mhkv.OpenError);
    assert.equal(error.code, 'wrong-encryption-key');
  }));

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
      assert.equal(live, 1);
      yield* store.set(volumeKey, 0.9);
      yield* Fiber.join(values);
      assert.deepEqual(seen, [0.5, 0.9]);
      assert.equal(live, 0);

      const kinds: string[] = [];
      const changes = yield* store.changes.pipe(
        Stream.runForEach((batch) => Effect.sync(() => kinds.push(batch.kind))),
        Effect.forkChild,
      );
      yield* until(() => live === 1);
      yield* store.set(volumeKey, 0.1);
      yield* until(() => kinds.length === 1);
      assert.deepEqual(kinds, ['local-keys']);
      yield* Fiber.interrupt(changes);
      assert.equal(live, 0);

      store.store.setDouble('volume', 9);
      const failure = yield* store.values(volumeKey).pipe(Stream.runDrain, Effect.flip);
      assert.equal(failure._tag, 'MhkvCodingError');
      assert.equal(live, 0);

      const closing = yield* store.changes.pipe(Stream.runCollect, Effect.forkChild);
      yield* until(() => live === 1);
      store.store.close();
      const last = (yield* Fiber.join(closing)).at(-1);
      assert.equal(last?.reason, 'closed');
    }),
  );
});

test('a store serves as a KeyValueStore', async () => {
  const store = mhkv.openTemporary();
  const kv = toKeyValueStore(store);
  await Effect.runPromise(
    Effect.gen(function* () {
      assert.equal(yield* kv.get('a'), undefined);
      yield* kv.set('a', 'text');
      yield* kv.set('b', new Uint8Array([1, 255]));
      assert.equal(yield* kv.get('a'), 'text');
      assert.equal(store.getString('a'), 'text');
      assert.deepEqual(yield* kv.getUint8Array('b'), new Uint8Array([1, 255]));
      assert.equal(yield* kv.modify('a', (text) => `${text}!`), 'text!');
      assert.equal(yield* kv.get('a'), 'text!');
      assert.equal(yield* kv.modify('missing', () => 'no'), undefined);
      assert.equal(yield* kv.has('missing'), false);
      assert.equal(yield* kv.size, 2);

      yield* kv.set('user:1', 'x');
      yield* kv.clearPrefix('user:');
      assert.deepEqual([...(yield* kv.keys)].sort(), ['a', 'b']);

      const sessions = KeyValueStore.toSchemaStore(kv, Session);
      yield* sessions.set('session', blob);
      assert.deepEqual(yield* sessions.get('session'), Option.some(blob));

      yield* kv.remove('a');
      yield* kv.clear;
      assert.equal(yield* kv.isEmpty, true);

      assert.equal((yield* Effect.flip(kv.set('', 'x'))).method, 'set');
      store.close();
      for (const failing of [kv.set('a', 'x'), kv.remove('a'), kv.clear, kv.clearPrefix('a')]) {
        assert.equal((yield* Effect.flip(failing))._tag, 'KeyValueStoreError');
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
      assert.deepEqual(yield* get(withDefault), { theme: 'dark', size: 1 });
      yield* update(settings, () => Option.some({ theme: 'light', size: 2 }));
      yield* update(settings, Option.map((s) => ({ ...s, theme: 'dark' })));
      assert.deepEqual(yield* get(settings), Option.some({ theme: 'dark', size: 2 }));
      // @ts-expect-error 'blue' is not a theme.
      const rejected = update(withDefault, (s) => ({ ...s, theme: 'blue' }));
      assert.ok(Exit.isFailure(yield* Effect.exit(rejected)));
    }),
  );
});
