import { Option, Result, Schema } from 'effect';
import { type Atom, AtomRegistry } from 'effect/reactivity';
import { Key, Mode, open, openTemporary } from 'node-mhkv';
import { expect, test } from 'vitest';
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
  expect(registry.get(language)).toBe('en');
  expect(registry.get(name)).toStrictEqual(Result.succeed(Option.none()));
  raw.set(locale, 'fr');
  raw.setString('user', '{');
  expect(registry.get(language)).toBe('fr');
  expect(registry.get(pair).locale).toBe('fr');
  expect(Result.isFailure(registry.get(pair).user)).toBe(true);
  expect(Result.isFailure(registry.get(name))).toBe(true);
  raw.set(user, 'blob');
  expect(registry.get(pair).user).toStrictEqual(Result.succeed(Option.some('blob')));
  expect(registry.get(name)).toStrictEqual(registry.get(pair).user);
  raw.close();
  expect(registry.get(pair)).toStrictEqual({ locale: 'en', user: Result.succeed(Option.none()) });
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
  expect(seen).toStrictEqual([
    { locale: 'en', settings: Result.succeed(Option.none()) },
    { locale: 'fr', settings: Result.succeed(Option.some({ volume: 1 })) },
  ]);
  registry.dispose();
  expect(cancelled).toBe(1);
});
