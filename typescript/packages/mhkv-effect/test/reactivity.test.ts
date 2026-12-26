import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect, Queue } from 'effect';
import { Reactivity } from 'effect/reactivity';
import { Key, openTemporary } from 'node-mhkv';
import { fromStore } from '../src/index.js';
import { connect } from '../src/Reactivity.js';

const locale = Key.string('locale', { default: 'en' });
const name = Key.string('name', { default: 'guest' });

test('one connection invalidates overlapping queries once per batch, then disconnects', async () => {
  using raw = openTemporary();
  const store = fromStore(raw);
  await Effect.runPromise(Effect.gen(function* () {
    const service = yield* Reactivity.Reactivity;
    let invalidations = 0;
    const cancel = service.registerUnsafe(['session', 'locale'], () => invalidations++);
    const profile = yield* Reactivity.query(store.snapshot({ locale, name }), ['session', 'locale']);
    const user = yield* Reactivity.query(store.get(name), ['session']);
    assert.deepEqual(yield* Queue.take(profile), { locale: 'en', name: 'guest' });
    assert.equal(yield* Queue.take(user), 'guest');

    yield* Effect.scoped(Effect.gen(function* () {
      yield* connect(store, { session: [name], locale: [locale] });
      raw.setString('other', 'unrelated');
      raw.withExclusiveLock((s) => {
        s.set(name, 'blob');
        s.set(locale, 'fr');
      });
      assert.deepEqual(yield* Queue.take(profile), { locale: 'fr', name: 'blob' });
      assert.equal(yield* Queue.take(user), 'blob');
      assert.equal(invalidations, 1);
    }));
    raw.set(locale, 'de');
    assert.equal(invalidations, 1);
    cancel();
  }).pipe(Effect.scoped, Effect.provide(Reactivity.layer), Effect.timeout(3000)));
});

test('a selector can use record IDs and receives whole-store changes', async () => {
  using raw = openTemporary();
  await Effect.runPromise(Effect.gen(function* () {
    const service = yield* Reactivity.Reactivity;
    let changed = 0;
    const cancel = service.registerUnsafe({ users: [42] }, () => changed++);
    yield* connect(fromStore(raw), (batch) =>
      batch.hasChangeCandidate('users.42') ? { users: [42] } : [],
    );
    raw.setString('users.1', 'ignored');
    raw.setString('users.42', 'blob');
    raw.close();
    assert.equal(changed, 2);
    cancel();
  }).pipe(Effect.scoped, Effect.provide(Reactivity.layer)));
});
