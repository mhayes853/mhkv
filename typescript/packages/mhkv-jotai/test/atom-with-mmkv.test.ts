import { atom, createStore } from 'jotai/vanilla';
import { RESET } from 'jotai/vanilla/utils';
import type { KeyResult } from 'mhkv-core';
import { zodKey } from 'mhkv-zod';
import { Expiry, Key, KeyCodingError, openTemporary } from 'node-mhkv';
import { expect, test, vi } from 'vitest';
import * as z from 'zod';
import { atomWithMMKV } from '../src/index.js';

const count = Key.int32('count', { default: 0 });

test('unmounted updates read under the lock and invalidate the cached value', () => {
  using store = openTemporary();
  const ui = createStore();
  const counter = atomWithMMKV(count, store);
  expect(ui.get(counter)).toBe(0);
  store.set(count, 10);
  const lock = vi.spyOn(store, 'withExclusiveLock');
  const write = vi.spyOn(store, 'setInt32');
  const options = { expiry: Expiry.after(60) };
  const accepted: boolean = ui.set(counter, (n) => n + 1, options);
  expect(accepted).toBe(true);
  expect(lock).toHaveBeenCalledOnce();
  expect(write.mock.calls[0]).toStrictEqual(['count', 11, options]);
  expect(ui.get(counter)).toBe(11);
  expect(store.getInt32('count')).toBe(11);
  expect(ui.set(counter, () => RESET)).toBe(true);
  expect(ui.get(counter)).toBe(0);
  expect(ui.set(counter, RESET)).toBe(false);
  expect(ui.set(counter, () => RESET)).toBe(false);
  if (false) {
    // @ts-expect-error Missing values are removed with RESET.
    ui.set(counter, undefined);
    // @ts-expect-error An updater must be synchronous.
    ui.set(counter, async (n: number) => n + 1);
  }
});

test('derived consumers see accepted values, remounts, and closure', () => {
  using store = openTemporary();
  const ui = createStore();
  const name = atomWithMMKV(Key.string('name'), store);
  const greeting = atom((get) => 'Hello ' + (get(name) ?? 'Guest'));
  const seen: string[] = [];
  const stop = ui.sub(greeting, () => seen.push(ui.get(greeting)));
  expect(ui.get(name)).toBeUndefined();
  expect(ui.set(name, (previous) => previous ?? 'Ada')).toBe(true);
  expect(ui.set(name, RESET)).toBe(true);
  stop();
  store.setString('name', 'Sam');
  expect(seen).toStrictEqual(['Hello Ada', 'Hello Guest']);
  const again = ui.sub(greeting, () => {});
  expect(ui.get(name)).toBe('Sam');
  store.close();
  expect(ui.get(name)).toBeUndefined();
  expect(ui.set(name, 'rejected')).toBe(false);
  expect(ui.set(name, () => expect.unreachable('no lock'))).toBe(false);
  expect(ui.get(name)).toBeUndefined();
  again();
});

test('coded reads throw or return a recoverable result, and writes always validate', () => {
  using store = openTemporary();
  const ui = createStore();
  const key = zodKey('age', z.number().positive());
  const age = atomWithMMKV(key, store);
  const result = atomWithMMKV(key, store, { errors: 'result' });
  const stop = ui.sub(age, () => {});
  const stopResult = ui.sub(result, () => {});
  const initial: KeyResult<number | undefined> = ui.get(result);
  expect(initial).toStrictEqual({ ok: true, value: undefined });
  store.setString('age', '{');
  expect(() => ui.get(age)).toThrow(KeyCodingError);
  expect(ui.get(result)).toStrictEqual({ ok: false, error: expect.any(KeyCodingError) });
  expect(() => ui.set(result, (n) => n ?? 1)).toThrow(KeyCodingError);
  expect(() => ui.set(age, -1)).toThrow(KeyCodingError);
  expect(ui.set(result, 12)).toBe(true);
  expect(ui.get(age)).toBe(12);
  expect(ui.get(result)).toStrictEqual({ ok: true, value: 12 });
  stop();
  stopResult();
});
