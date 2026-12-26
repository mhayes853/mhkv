import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect, Fiber, Layer, Queue, Schema, Stream } from 'effect';
import { AsyncResult, Atom, AtomRegistry, Reactivity } from 'effect/reactivity';
import { Key, openTemporary } from 'node-mhkv';
import { fromStore, schemaKey } from '../src/index.js';
import { connect, stream } from '../src/Reactivity.js';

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

test('a query reads consistent inputs and a new trigger interrupts unfinished work', async () => {
  using raw = openTemporary();
  await Effect.runPromise(Effect.gen(function* () {
    const started = yield* Queue.make<string>();
    const released: string[] = [];
    const service = yield* Reactivity.Reactivity;
    let registrations = 0;
    const counting = Reactivity.Reactivity.of({
      ...service,
      registerUnsafe(keys, run) {
        const cancel = service.registerUnsafe(keys, run);
        registrations++;
        return () => { registrations--; cancel(); };
      },
    });
    const dashboard = stream(fromStore(raw), { name, locale }, (state) =>
      Effect.gen(function* () {
        const id = state.name + '.' + state.locale;
        yield* Effect.addFinalizer(() => Effect.sync(() => released.push(id)));
        yield* Queue.offer(started, id);
        if (state.name === 'guest') return yield* Effect.never;
        return id;
      }),
      { reactivityKeys: ['server'] },
    );
    const fiber = yield* dashboard.pipe(
      Stream.take(2),
      Stream.runCollect,
      Effect.provideService(Reactivity.Reactivity, counting),
      Effect.forkChild,
    );
    assert.equal(yield* Queue.take(started), 'guest.en');
    raw.setString('unrelated', 'ignore');
    raw.withExclusiveLock((s) => {
      s.set(name, 'blob');
      s.set(locale, 'fr');
    });
    assert.equal(yield* Queue.take(started), 'blob.fr');
    assert.equal(released[0], 'guest.en');
    assert.equal(registrations, 1);
    yield* Reactivity.invalidate(['server']);
    assert.deepEqual(yield* Fiber.join(fiber), ['blob.fr', 'blob.fr']);
    assert.equal(registrations, 0);
    assert.deepEqual(released, ['guest.en', 'blob.fr', 'blob.fr']);
  }).pipe(Effect.provide(Reactivity.layer), Effect.timeout(3000)));
});

test('closing the store interrupts a running query and prevents new reads', async () => {
  const raw = openTemporary();
  await Effect.runPromise(Effect.gen(function* () {
    const started = yield* Queue.make<void>();
    let interrupted = false;
    const query = stream(fromStore(raw), { name }, () =>
      Effect.gen(function* () {
        yield* Queue.offer(started, undefined);
        yield* Effect.never;
      }).pipe(Effect.onInterrupt(() => Effect.sync(() => { interrupted = true; }))),
    );
    const fiber = yield* Effect.forkChild(Stream.runDrain(query));
    yield* Queue.take(started);
    raw.close();
    yield* Fiber.join(fiber);
    assert.ok(interrupted);
    assert.deepEqual(yield* Stream.runCollect(query), []);
  }).pipe(Effect.provide(Reactivity.layer), Effect.timeout(3000)));
});

test('query and snapshot failures reach the stream error channel', async () => {
  using raw = openTemporary();
  const store = fromStore(raw);
  const key = schemaKey('name', Schema.Number);
  const query = stream(store, { key }, () => Effect.fail('query failed'));
  const failure = Stream.runDrain(query).pipe(Effect.flip, Effect.provide(Reactivity.layer), Effect.timeout(3000));
  assert.equal(await Effect.runPromise(failure), 'query failed');
  raw.setString('name', '"bad"');
  const error = await Effect.runPromise(failure);
  assert.equal(typeof error === 'object' && error._tag, 'MhkvCodingError');
});

test('an atom and a stream share one connection in an Atom runtime', async () => {
  using raw = openTemporary();
  const store = fromStore(raw);
  const registry = AtomRegistry.make();
  let listeners = 0;
  const subscribe = raw.subscribe.bind(raw);
  raw.subscribe = (listener) => {
    listeners++;
    return subscribe(listener);
  };
  const connection = connect(store, { locale: [locale] });
  const runtime = Atom.runtime(Layer.effectDiscard(connection));
  const language = runtime.atom(store.get(locale)).pipe(Atom.withReactivity(['locale']));
  const updates = runtime.atom(Reactivity.stream(store.get(locale), ['locale']));
  try {
    await Effect.runPromise(Effect.gen(function* () {
      const seen = yield* Queue.make<string>();
      registry.mount(language);
      registry.subscribe(updates, (result) => {
        if (AsyncResult.isSuccess(result)) Queue.offerUnsafe(seen, result.value);
      }, { immediate: true });
      assert.equal(yield* Queue.take(seen), 'en');
      assert.equal(yield* AtomRegistry.getResult(registry, language), 'en');
      raw.set(locale, 'fr');
      assert.equal(yield* Queue.take(seen), 'fr');
      assert.equal(yield* AtomRegistry.getResult(registry, language), 'fr');
      assert.equal(listeners, 1);
    }).pipe(Effect.timeout(3000)));
  } finally {
    registry.dispose();
  }
});
