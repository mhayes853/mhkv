import assert from 'node:assert/strict';
import test from 'node:test';
import { Key, KeyCodingError, Mode, open, openTemporary } from 'node-mhkv';
import { zodFields } from 'mhkv-zod';
import * as z from 'zod';
import type { StoreApi } from 'zustand/vanilla';
import { createMMKVStore } from '../src/index.js';

const keys = {
  theme: Key.string('ui.theme', { default: 'light' }),
  volume: Key.double('volume', { default: 1 }),
  nickname: Key.string('name'),
};
type Preferences = { theme: string; volume: number; nickname: string | undefined };

test('a vanilla Zustand store follows batches from other handles, even without subscribers', (t) => {
  using store = openTemporary();
  using other = open({ directory: store.directory, id: store.id, mode: Mode.SINGLE_PROCESS });
  other.set(keys.theme, 'dark');
  const subscribe = t.mock.method(store, 'subscribe');
  using prefs = createMMKVStore(keys, store);
  const vanilla: StoreApi<Preferences> = prefs;
  const initial = vanilla.getInitialState();
  assert.deepEqual(initial, { theme: 'dark', volume: 1, nickname: undefined });
  assert.equal(vanilla.getState(), initial);
  const seen: Preferences[][] = [];
  const stop = vanilla.subscribe((next, prev) => seen.push([next, prev]));
  other.setString('other', 'untouched');
  assert.equal(vanilla.getState(), initial);
  other.withExclusiveLock((s) => {
    s.set(keys.volume, 0.5);
    s.set(keys.nickname, 'Ada');
  });
  assert.deepEqual(seen, [[{ ...initial, volume: 0.5, nickname: 'Ada' }, initial]]);
  stop();
  other.set(keys.volume, 0.9);
  assert.equal(prefs.getState().volume, 0.9);
  assert.equal(seen.length, 1);
  assert.equal(prefs.getInitialState(), initial);
  assert.equal(subscribe.mock.callCount(), 1);
  const cancel = t.mock.method(subscribe.mock.calls[0]!.result!, 'cancel');
  prefs.dispose();
  prefs[Symbol.dispose]();
  assert.equal(cancel.mock.callCount(), 1);
  assert.equal(prefs.setState({ volume: 0 }), false);
  assert.equal(store.get(keys.volume), 0.9);
  assert.equal(store.set(keys.volume, 0.7), true);
  assert.equal(prefs.getState().volume, 0.9);
});

test('a functional update uses fresh values before the enclosing lock publishes a single batch', () => {
  using store = openTemporary();
  using prefs = createMMKVStore(keys, store);
  const seen: Preferences[] = [];
  prefs.subscribe((next) => seen.push(next));
  store.withExclusiveLock(() => {
    store.set(keys.volume, 5);
    assert.equal(prefs.getState().volume, 1);
    assert.equal(prefs.setState((s) => ({ volume: s.volume + 1, nickname: 'Sam' })), true);
    assert.equal(store.get(keys.volume), 6);
    assert.equal(seen.length, 0);
  });
  assert.deepEqual(seen, [{ theme: 'light', volume: 6, nickname: 'Sam' }]);
  assert.throws(() => prefs.setState(() => { throw new Error('stop'); }), /stop/);
  assert.equal(prefs.setState({}), true);
  assert.equal(prefs.setState((state) => state), true);
  assert.equal(store.contains(keys.theme), false);
  assert.equal(seen.length, 1);
});

test('replacement requires the whole selection and undefined restores missing-value behavior', () => {
  using store = openTemporary();
  store.setString('other', 'keep');
  using prefs = createMMKVStore(keys, store);
  assert.equal(prefs.setState({ theme: 'light', nickname: 'Ada' }), true);
  assert.equal(store.contains(keys.theme), true);
  assert.equal(prefs.setState({ theme: undefined }), true);
  assert.equal(prefs.getState().theme, 'light');
  assert.equal(store.contains(keys.theme), false);
  assert.equal(prefs.getState().nickname, 'Ada');
  // @ts-expect-error Even properties without a default must be specified.
  assert.throws(() => prefs.setState({ theme: 'dark', volume: 0 }, true), /every selected key/);
  // @ts-expect-error Unknown properties are rejected before anything is written.
  assert.throws(() => prefs.setState({ volume: 0, other: 'oops' }), /Unknown state property/);
  assert.equal(store.contains(keys.volume), false);
  assert.equal(prefs.setState((s) => ({ ...s, volume: 0.3, nickname: undefined }), true), true);
  assert.equal(store.contains(keys.nickname), false);
  assert.equal(prefs.setState({ nickname: undefined }), true);
  assert.equal(prefs.setState(prefs.getInitialState(), true), true);
  assert.deepEqual(prefs.getState(), prefs.getInitialState());
  assert.equal(store.getString('other'), 'keep');
  if (false) {
    // @ts-expect-error Typed writes must match the key.
    prefs.setState({ volume: 'quiet' });
    // @ts-expect-error The snapshot is read-only.
    prefs.getState().theme = 'dark';
  }
});

test('a rejected property warns without the value and successful siblings publish together', () => {
  using store = openTemporary({ itemSizeLimit: 64 });
  const rejected: (keyof typeof keys)[] = [];
  const warnings: string[] = [];
  using prefs = createMMKVStore(keys, store, { onWriteRejected: (key) => rejected.push(key) });
  const seen: Preferences[] = [];
  prefs.subscribe((s) => seen.push(s));
  const previousLevel = store.log.minimumLevel;
  store.log.setHandler((m) => {
    if (m.file === 'mhkv-zustand') warnings.push(m.text);
  });
  try {
    const large = 'private'.repeat(100);
    assert.equal(prefs.setState({ nickname: 'Sam', theme: large, volume: 0.4 }), false);
    assert.deepEqual(seen, [{ nickname: 'Sam', theme: 'light', volume: 0.4 }]);
    assert.deepEqual(rejected, ['theme']);
    assert.deepEqual(warnings, ['MMKV rejected setState for key "theme"']);
    store.log.minimumLevel = 'none';
    assert.equal(prefs.setState({ nickname: large }), false);
    assert.deepEqual(rejected, ['theme', 'nickname']);
    assert.equal(warnings.length, 1);
    assert.equal(seen.length, 1);
  } finally {
    store.log.minimumLevel = previousLevel;
    store.log.setHandler(null);
  }
});

test('a coding error prevents earlier writes and removals, including for schema groups', () => {
  using store = openTemporary();
  const point = zodFields('point', z.object({ x: z.number().positive(), y: z.number() }));
  const json = Key.json<number | null>('json');
  let encodes = 0;
  const size = Key.coded(Key.int32('size'), {
    encode: (x: number) => { encodes++; return x; },
    decode: (x) => x,
  });
  using prefs = createMMKVStore({ point, size, json }, store);
  assert.equal(prefs.setState({ json: null }), true);
  assert.throws(() => prefs.setState({ json: undefined, size: 1.5 }), KeyCodingError);
  assert.equal(prefs.getState().json, null);
  assert.throws(() => prefs.setState({ size: 3, point: { x: 0, y: 1 } }), KeyCodingError);
  assert.equal(store.contains(size), false);
  encodes = 0;
  assert.equal(prefs.setState({ size: 5, point: { x: 2, y: 3 } }), true);
  assert.equal(encodes, 1);
  store.set(point.fields.x, 4);
  assert.deepEqual(prefs.getState().point, { x: 4, y: 3 });
  assert.equal(prefs.setState({ point: undefined }), true);
  assert.equal(store.contains(point), false);
  assert.throws(() => createMMKVStore({ point, x: point.fields.x }, store), /Overlapping/);
});

test('a malformed external value leaves the last good snapshot until repair', () => {
  using store = openTemporary();
  const user = Key.json<string>('user');
  store.set(user, 'Ada');
  using prefs = createMMKVStore({ user }, store);
  store.setString('user', '{');
  assert.equal(prefs.getState().user, 'Ada');
  assert.throws(() => createMMKVStore({ user }, store), KeyCodingError);
  assert.equal(prefs.setState({ user: 'Sam' }), true);
  assert.equal(prefs.getState().user, 'Sam');
});

test('an unavailable lock skips updaters and close publishes missing values', () => {
  using store = openTemporary({ mode: Mode.MULTI_PROCESS });
  using prefs = createMMKVStore(keys, store);
  prefs.setState({ theme: 'dark' });
  store.suspend();
  assert.equal(prefs.setState(() => assert.fail('must not run')), false);
  store.resume();
  assert.equal(prefs.getState().theme, 'dark');
  store.close();
  assert.equal(prefs.getState().theme, 'light');
  assert.equal(prefs.setState({ theme: 'blue' }), false);
});
