import { zodFields } from 'mhkv-zod';
import { Key, KeyCodingError, Mode, open, openTemporary } from 'node-mhkv';
import { expect, test, vi } from 'vitest';
import * as z from 'zod';
import type { StoreApi } from 'zustand/vanilla';
import { createMMKVStore } from '../src/index.js';

const keys = {
  theme: Key.string('ui.theme', { default: 'light' }),
  volume: Key.double('volume', { default: 1 }),
  nickname: Key.string('name'),
};
type Preferences = { theme: string; volume: number; nickname: string | undefined };

test('a vanilla Zustand store follows batches from other handles, even without subscribers', () => {
  using store = openTemporary();
  using other = open({ directory: store.directory, id: store.id, mode: Mode.SINGLE_PROCESS });
  other.set(keys.theme, 'dark');
  const subscribe = vi.spyOn(store, 'subscribe');
  using prefs = createMMKVStore(keys, store);
  const vanilla: StoreApi<Preferences> = prefs;
  const initial = vanilla.getInitialState();
  expect(initial).toStrictEqual({ theme: 'dark', volume: 1, nickname: undefined });
  expect(vanilla.getState()).toBe(initial);
  const seen: Preferences[][] = [];
  const stop = vanilla.subscribe((next, prev) => seen.push([next, prev]));
  other.setString('other', 'untouched');
  expect(vanilla.getState()).toBe(initial);
  other.withExclusiveLock((s) => {
    s.set(keys.volume, 0.5);
    s.set(keys.nickname, 'Ada');
  });
  expect(seen).toStrictEqual([[{ ...initial, volume: 0.5, nickname: 'Ada' }, initial]]);
  stop();
  other.set(keys.volume, 0.9);
  expect(prefs.getState().volume).toBe(0.9);
  expect(seen.length).toBe(1);
  expect(prefs.getInitialState()).toBe(initial);
  expect(subscribe).toHaveBeenCalledOnce();
  const cancel = vi.spyOn(subscribe.mock.results[0]!.value, 'cancel');
  prefs.dispose();
  prefs[Symbol.dispose]();
  expect(cancel).toHaveBeenCalledOnce();
  expect(prefs.setState({ volume: 0 })).toBe(false);
  expect(store.get(keys.volume)).toBe(0.9);
  expect(store.set(keys.volume, 0.7)).toBe(true);
  expect(prefs.getState().volume).toBe(0.9);
});

test('a functional update uses fresh values before the enclosing lock publishes a single batch', () => {
  using store = openTemporary();
  using prefs = createMMKVStore(keys, store);
  const seen: Preferences[] = [];
  prefs.subscribe((next) => seen.push(next));
  store.withExclusiveLock(() => {
    store.set(keys.volume, 5);
    expect(prefs.getState().volume).toBe(1);
    expect(prefs.setState((s) => ({ volume: s.volume + 1, nickname: 'Sam' }))).toBe(true);
    expect(store.get(keys.volume)).toBe(6);
    expect(seen.length).toBe(0);
  });
  expect(seen).toStrictEqual([{ theme: 'light', volume: 6, nickname: 'Sam' }]);
  expect(() => prefs.setState(() => { throw new Error('stop'); })).toThrow(/stop/);
  expect(prefs.setState({})).toBe(true);
  expect(prefs.setState((state) => state)).toBe(true);
  expect(store.contains(keys.theme)).toBe(false);
  expect(seen.length).toBe(1);
});

test('replacement requires the whole selection and undefined restores missing-value behavior', () => {
  using store = openTemporary();
  store.setString('other', 'keep');
  using prefs = createMMKVStore(keys, store);
  expect(prefs.setState({ theme: 'light', nickname: 'Ada' })).toBe(true);
  expect(store.contains(keys.theme)).toBe(true);
  expect(prefs.setState({ theme: undefined })).toBe(true);
  expect(prefs.getState().theme).toBe('light');
  expect(store.contains(keys.theme)).toBe(false);
  expect(prefs.getState().nickname).toBe('Ada');
  // @ts-expect-error Even properties without a default must be specified.
  expect(() => prefs.setState({ theme: 'dark', volume: 0 }, true)).toThrow(/every selected key/);
  // @ts-expect-error Unknown properties are rejected before anything is written.
  expect(() => prefs.setState({ volume: 0, other: 'oops' })).toThrow(/Unknown state property/);
  expect(store.contains(keys.volume)).toBe(false);
  expect(prefs.setState((s) => ({ ...s, volume: 0.3, nickname: undefined }), true)).toBe(true);
  expect(store.contains(keys.nickname)).toBe(false);
  expect(prefs.setState({ nickname: undefined })).toBe(true);
  expect(prefs.setState(prefs.getInitialState(), true)).toBe(true);
  expect(prefs.getState()).toStrictEqual(prefs.getInitialState());
  expect(store.getString('other')).toBe('keep');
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
  using prefs = createMMKVStore(keys, store, { onWriteRejected: (key) => rejected.push(key) });
  const seen: Preferences[] = [];
  prefs.subscribe((s) => seen.push(s));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(prefs.setState({ nickname: 'Sam', theme: 'private'.repeat(100), volume: 0.4 })).toBe(false);
  expect(seen).toStrictEqual([{ nickname: 'Sam', theme: 'light', volume: 0.4 }]);
  expect(rejected).toStrictEqual(['theme']);
  expect(warn.mock.calls).toStrictEqual([['[mhkv-zustand] MMKV rejected setState for key "theme"']]);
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
  expect(prefs.setState({ json: null })).toBe(true);
  expect(() => prefs.setState({ json: undefined, size: 1.5 })).toThrow(KeyCodingError);
  expect(prefs.getState().json).toBeNull();
  expect(() => prefs.setState({ size: 3, point: { x: 0, y: 1 } })).toThrow(KeyCodingError);
  expect(store.contains(size)).toBe(false);
  encodes = 0;
  expect(prefs.setState({ size: 5, point: { x: 2, y: 3 } })).toBe(true);
  expect(encodes).toBe(1);
  store.set(point.fields.x, 4);
  expect(prefs.getState().point).toStrictEqual({ x: 4, y: 3 });
  expect(prefs.setState({ point: undefined })).toBe(true);
  expect(store.contains(point)).toBe(false);
  expect(() => createMMKVStore({ point, x: point.fields.x }, store)).toThrow(/Overlapping/);
});

test('a malformed external value leaves the last good snapshot until repair', () => {
  using store = openTemporary();
  const user = Key.json<string>('user');
  store.set(user, 'Ada');
  using prefs = createMMKVStore({ user }, store);
  store.setString('user', '{');
  expect(prefs.getState().user).toBe('Ada');
  expect(() => createMMKVStore({ user }, store)).toThrow(KeyCodingError);
  expect(prefs.setState({ user: 'Sam' })).toBe(true);
  expect(prefs.getState().user).toBe('Sam');
});

test('an unavailable lock skips updaters and close publishes missing values', () => {
  using store = openTemporary({ mode: Mode.MULTI_PROCESS });
  using prefs = createMMKVStore(keys, store);
  prefs.setState({ theme: 'dark' });
  store.suspend();
  expect(prefs.setState(() => expect.unreachable('must not run'))).toBe(false);
  store.resume();
  expect(prefs.getState().theme).toBe('dark');
  store.close();
  expect(prefs.getState().theme).toBe('light');
  expect(prefs.setState({ theme: 'blue' })).toBe(false);
});
