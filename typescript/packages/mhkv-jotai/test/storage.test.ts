import { createStore } from 'jotai/vanilla';
import { atomWithStorage, RESET } from 'jotai/vanilla/utils';
import { log, openTemporary, type LogMessage } from 'node-mhkv';
import { expect, test, vi } from 'vitest';
import { createMMKVStorage } from '../src/index.js';

test('one adapter infers each value type, respects getOnInit and follows MMKV changes', () => {
  using store = openTemporary();
  const storage = createMMKVStorage(store);
  store.setString('count', '7');
  store.setString('theme', '"dark"');
  const count = atomWithStorage('count', 0, storage, { getOnInit: true });
  const theme = atomWithStorage('theme', 'light', storage);
  const ui = createStore();
  const initial: number = ui.get(count);
  expect(initial).toBe(7);
  expect(ui.get(theme)).toBe('light');
  const unsubscribe = ui.sub(theme, () => {});
  expect(ui.get(theme)).toBe('dark');
  ui.set(theme, 'blue');
  expect(store.getString('theme')).toBe('"blue"');
  ui.set(count, (n) => n + 1);
  expect(store.getString('count')).toBe('8');
  store.setString('theme', '{');
  expect(ui.get(theme)).toBe('light');
  store.setString('theme', '"dark"');
  expect(ui.get(theme)).toBe('dark');
  ui.set(theme, RESET);
  expect(store.contains('theme')).toBe(false);
  expect(ui.get(theme)).toBe('light');
  unsubscribe();
  if (false) {
    // @ts-expect-error A shared adapter must not widen the number atom.
    ui.set(count, '7');
  }
});

test('rejected writes warn without values and restore every mounted atom', () => {
  using store = openTemporary();
  store.setString('theme', '"original"');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const theme = atomWithStorage('theme', 'light', createMMKVStorage(store));
  const first = createStore();
  const second = createStore();
  const stopFirst = first.sub(theme, () => {});
  const stopSecond = second.sub(theme, () => {});
  vi.spyOn(store, 'setString').mockReturnValue(false);
  vi.spyOn(store, 'remove').mockReturnValue(false);
  first.set(theme, 'private');
  expect(first.get(theme)).toBe('original');
  second.set(theme, RESET);
  expect(second.get(theme)).toBe('original');
  expect(warn.mock.calls).toStrictEqual([
    ['[mhkv-jotai] MMKV rejected setItem for key "theme"'],
    ['[mhkv-jotai] MMKV rejected removeItem for key "theme"'],
  ]);
  stopFirst();
  stopSecond();
});

test('resetting a missing key is silent, and a rejected write refreshes on remount', () => {
  using store = openTemporary();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const count = atomWithStorage('count', 0, createMMKVStorage(store));
  const ui = createStore();
  ui.set(count, RESET);
  expect(warn).not.toHaveBeenCalled();
  store.close();
  ui.set(count, 10);
  expect(warn).toHaveBeenCalledOnce();
  const stop = ui.sub(count, () => {});
  expect(ui.get(count)).toBe(0);
  ui.set(count, 12);
  expect(ui.get(count)).toBe(0);
  stop();
});

test('filtering a warning or throwing from a custom logger cannot prevent rollback', () => {
  using store = openTemporary();
  const ui = createStore();
  const name = atomWithStorage('name', 'guest', createMMKVStorage(store));
  const stop = ui.sub(name, () => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(store, 'setString').mockReturnValue(false);
  const previous = log.minimumLevel;
  const seen: LogMessage[] = [];
  try {
    log.setHandler((message) => {
      seen.push(message);
      throw new Error('logger unavailable');
    });
    log.minimumLevel = 'error';
    ui.set(name, 'private');
    expect(ui.get(name)).toBe('guest');
    expect(seen.length).toBe(0);
    log.minimumLevel = 'warning';
    ui.set(name, 'private');
    expect(ui.get(name)).toBe('guest');
    expect(seen).toStrictEqual([{
      level: 'warning', file: 'mhkv-jotai', functionName: 'setItem', line: 0,
      text: 'MMKV rejected setItem for key "name"',
    }]);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    log.setHandler(null);
    log.minimumLevel = previous;
    stop();
  }
});
