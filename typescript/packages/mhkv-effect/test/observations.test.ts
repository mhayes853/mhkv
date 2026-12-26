import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect, Option, Result, Schema, Stream } from 'effect';
import { Key, openTemporary } from 'node-mhkv';
import { type CodingError, fromStore, schemaFields, schemaKey, type LockUnavailable } from '../src/index.js';

const count = Key.double('count', { default: 0 });
const name = Key.string('name');
const level = schemaKey('level', Schema.Number);
const settings = schemaFields('settings', Schema.Struct({ enabled: Schema.Boolean }), { separator: '/' });

test('a snapshot infers the values and the failures of just the selected keys', async () => {
  using raw = openTemporary();
  const store = fromStore(raw);
  const read: Effect.Effect<{ count: number; name: Option.Option<string> }, LockUnavailable> =
    store.snapshot({ count, name });
  assert.deepEqual(Effect.runSync(read), { count: 0, name: Option.none() });
  const plain: Stream.Stream<{ count: number }> = store.snapshots({ count });
  assert.deepEqual(await Effect.runPromise(Stream.runHead(plain)), Option.some({ count: 0 }));
  const coded: Stream.Stream<{ level: Option.Option<number> }, CodingError> = store.snapshots({ level });
  // @ts-expect-error Decoding level can fail.
  const invalid: Stream.Stream<unknown> = store.snapshots({ count, level });
  // @ts-expect-error A name alone doesn't specify its wire type.
  store.snapshot({ count: 'count' });
  raw.setString('level', '"wrong"');
  assert.equal(Effect.runSync(Effect.flip(store.snapshot({ level })))._tag, 'MhkvCodingError');
  assert.equal((await Effect.runPromise(Effect.flip(Stream.runDrain(coded))))._tag, 'MhkvCodingError');
  raw.close();
  assert.equal(Effect.runSync(Effect.flip(read))._tag, 'MhkvLockUnavailable');
});

test('valueResults recovers from an invalid initial value and reports removal', async () => {
  using raw = openTemporary();
  raw.setString('level', '"wrong"');
  const source: Stream.Stream<Result.Result<Option.Option<number>, CodingError>> =
    fromStore(raw).valueResults(level);
  const values = await Effect.runPromise(source.pipe(
    Stream.take(3),
    Stream.tap((result) => Effect.sync(() => {
      if (Result.isFailure(result)) raw.set(level, 2);
      else raw.remove(level);
    })),
    Stream.runCollect,
    Effect.timeout(3000),
  ));
  assert.equal(Result.getFailure(values[0]!).pipe(Option.getOrThrow)._tag, 'MhkvCodingError');
  assert.deepEqual(values.slice(1), [Result.succeed(Option.some(2)), Result.succeed(Option.none())]);
});

test('a snapshot follows whole field keys and individual fields in the same write', async () => {
  using raw = openTemporary();
  const store = fromStore(raw);
  const values = await Effect.runPromise(store.snapshots({ count, settings, on: settings.fields.enabled }).pipe(
    Stream.take(2),
    Stream.tap(({ count: n }) => Effect.sync(() => {
      if (n === 0) raw.withExclusiveLock((s) => {
        s.set(count, 1);
        s.set(settings.fields.enabled, true);
      });
    })),
    Stream.runCollect,
    Effect.timeout(3000),
  ));
  assert.deepEqual(values, [
    { count: 0, settings: Option.none(), on: Option.none() },
    { count: 1, settings: Option.some({ enabled: true }), on: Option.some(true) },
  ]);
});
