import { createStore, type Atom } from 'jotai/vanilla';
import type { KeyResult } from 'mhkv-core';
import { zodFields } from 'mhkv-zod';
import { Key, KeyCodingError, Mode, open, openTemporary } from 'node-mhkv';
import { expect, test, vi } from 'vitest';
import * as z from 'zod';
import { atomWithMMKV, atomWithMMKVSnapshot } from '../src/index.js';

const locale = Key.string('locale', { default: 'en' });
const settings = zodFields('settings', z.object({ volume: z.number() }), { separator: '/' });

test('one filtered subscription and one locked snapshot for a batch from another handle', () => {
  using store = openTemporary();
  using writer = open({ directory: store.directory, id: store.id, mode: Mode.SINGLE_PROCESS });
  const ui = createStore();
  const subscribe = vi.spyOn(store, 'subscribe');
  const pair = atomWithMMKVSnapshot({ locale, volume: Key.double('volume') }, store);
  const seen: { locale: string; volume: number | undefined }[] = [];
  const stop = ui.sub(pair, () => seen.push(ui.get(pair)));
  const other = ui.sub(pair, () => {});
  expect(subscribe).toHaveBeenCalledOnce();
  const cancel = vi.spyOn(subscribe.mock.results[0]!.value, 'cancel');
  expect(ui.get(pair)).toStrictEqual({ locale: 'en', volume: undefined });
  seen.length = 0;
  const lock = vi.spyOn(store, 'withExclusiveLock');
  writer.setDouble('settings/other', 5);
  writer.withExclusiveLock((s) => {
    s.set(locale, 'fr');
    s.setDouble('volume', 0.8);
  });
  expect(lock).toHaveBeenCalledOnce();
  expect(seen).toStrictEqual([{ locale: 'fr', volume: 0.8 }]);
  stop();
  expect(cancel).not.toHaveBeenCalled();
  writer.clearAll();
  expect(ui.get(pair)).toStrictEqual({ locale: 'en', volume: undefined });
  other();
  expect(cancel).toHaveBeenCalledOnce();
});

test('schema groups follow field writes and a failed decode can stay local to one key', () => {
  using store = openTemporary();
  const ui = createStore();
  const keys = { locale, settings, user: Key.json<string>('user') };
  const pair = atomWithMMKVSnapshot(keys, store);
  const results: Atom<{
    locale: string;
    settings: KeyResult<{ volume: number } | undefined>;
    user: KeyResult<string | undefined>;
  }> = atomWithMMKVSnapshot(keys, store, { errors: 'result' });
  const stop = ui.sub(pair, () => {});
  const stopResults = ui.sub(results, () => {});
  const volume = atomWithMMKV(settings.fields.volume, store);
  ui.set(volume, 0.4);
  expect(ui.get(pair).settings).toStrictEqual({ volume: 0.4 });
  store.setString('user', '{');
  expect(() => ui.get(pair)).toThrow(KeyCodingError);
  expect(ui.get(results).user.ok).toBe(false);
  expect(ui.get(results).settings).toStrictEqual({ ok: true, value: { volume: 0.4 } });
  store.set(keys.user, 'Ada');
  expect(ui.get(pair).user).toBe('Ada');
  store.close();
  expect(ui.get(pair)).toStrictEqual({ locale: 'en', settings: undefined, user: undefined });
  expect(ui.get(results).user).toStrictEqual({ ok: true, value: undefined });
  stop();
  stopResults();
  if (false) {
    // @ts-expect-error Snapshots are read-only.
    ui.set(pair, {});
  }
});

test('a snapshot mounted during suspension reads defaults and recovers on resume', () => {
  using store = openTemporary({ mode: Mode.MULTI_PROCESS });
  const ui = createStore();
  const user = Key.json<string>('user');
  store.set(locale, 'fr');
  store.set(user, 'Ada');
  store.suspend();
  const pair = atomWithMMKVSnapshot({ locale, user }, store, { errors: 'result' });
  const stop = ui.sub(pair, () => {});
  expect(ui.get(pair)).toStrictEqual({ locale: 'en', user: { ok: true, value: undefined } });
  store.resume();
  expect(ui.get(pair)).toStrictEqual({ locale: 'fr', user: { ok: true, value: 'Ada' } });
  stop();
});
