import assert from 'node:assert/strict';
import test from 'node:test';
import { Option, Result, Schema } from 'effect';
import { type Atom, AtomRegistry } from 'effect/reactivity';
import { Key, Mode, open, openTemporary } from 'node-mhkv';
import * as MhkvAtom from '../src/Atom.js';
import { fromStore, schemaFields, schemaKey, type CodingError } from '../src/index.js';

const locale = Key.string('locale', { default: 'en' });
const user = schemaKey('user', Schema.String);
const settings = schemaFields('settings', Schema.Struct({ volume: Schema.Number }));

test('atoms update synchronously and keep decoding errors local to one value', () => {
  using raw = openTemporary();
  const store = fromStore(raw);
  const registry = AtomRegistry.make();
  const language: Atom.Atom<string> = MhkvAtom.make(store, locale);
  const name: Atom.Atom<Result.Result<Option.Option<string>, CodingError>> = MhkvAtom.make(store, user);
  const pair = MhkvAtom.snapshot(store, { locale, user });
  registry.mount(language);
  registry.mount(name);
  registry.mount(pair);
  assert.equal(registry.get(language), 'en');
  assert.deepEqual(registry.get(name), Result.succeed(Option.none()));
  raw.set(locale, 'fr');
  raw.setString('user', '{');
  assert.equal(registry.get(language), 'fr');
  assert.equal(registry.get(pair).locale, 'fr');
  assert.ok(Result.isFailure(registry.get(pair).user));
  assert.ok(Result.isFailure(registry.get(name)));
  raw.set(user, 'blob');
  assert.deepEqual(registry.get(pair).user, Result.succeed(Option.some('blob')));
  assert.deepEqual(registry.get(name), registry.get(pair).user);
  raw.close();
  assert.deepEqual(registry.get(pair), { locale: 'en', user: Result.succeed(Option.none()) });
  registry.dispose();
});

test('a second handle changes multiple keys in one snapshot and disposal releases the listener', () => {
  using raw = openTemporary();
  using writer = open({ directory: raw.directory, id: raw.id, mode: Mode.SINGLE_PROCESS });
  const registry = AtomRegistry.make();
  const keys = { locale, settings };
  const pair = MhkvAtom.snapshot(fromStore(raw), keys);
  const seen: MhkvAtom.SnapshotState<typeof keys>[] = [];
  const subscribe = raw.subscribe.bind(raw);
  let cancelled = 0;
  raw.subscribe = (listener) => {
    const sub = subscribe(listener);
    return { ...sub, cancel: () => { cancelled++; sub.cancel(); } };
  };
  registry.subscribe(pair, (value) => seen.push(value), { immediate: true });
  writer.setString('settings.other', 'ignored');
  writer.withExclusiveLock((s) => {
    s.set(locale, 'fr');
    s.set(settings.fields.volume, 1);
  });
  assert.deepEqual(seen, [
    { locale: 'en', settings: Result.succeed(Option.none()) },
    { locale: 'fr', settings: Result.succeed(Option.some({ volume: 1 })) },
  ]);
  registry.dispose();
  assert.equal(cancelled, 1);
});
