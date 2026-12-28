import { createLocalStorage, openTemporary } from 'node-mhkv';
import { expect, test, vi } from 'vitest';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';
import { createMMKVStorage } from '../src/index.js';

type Preferences = { theme: string; transient: boolean; choose: (theme: string) => void };
type Saved = Pick<Preferences, 'theme'>;

test('persist hydrates synchronously, keeps actions and saves only the selected state', async () => {
  using store = openTemporary();
  const storage = createMMKVStorage<Saved>(store);
  const standard = createJSONStorage<Saved>(() => createLocalStorage(store))!;
  standard.setItem('prefs', { state: { theme: 'dark' }, version: 0 });
  const prefs = createStore<Preferences>()(persist(
    (set) => ({ theme: 'system', transient: false, choose: (theme) => set({ theme }) }),
    { name: 'prefs', storage, partialize: ({ theme }) => ({ theme }) },
  ));
  expect(prefs.persist.hasHydrated()).toBe(true);
  expect(prefs.getState().theme).toBe('dark');
  prefs.setState({ transient: true });
  prefs.getState().choose('light');
  expect(standard.getItem('prefs')).toStrictEqual({ state: { theme: 'light' }, version: 0 });

  standard.setItem('prefs', { state: { theme: 'blue' }, version: 0 });
  expect(prefs.getState().theme).toBe('light');
  await prefs.persist.rehydrate();
  expect(prefs.getState().theme).toBe('blue');
  expect(prefs.getState().transient).toBe(true);
  prefs.persist.clearStorage();
  expect(store.contains('prefs')).toBe(false);
  expect(prefs.getState().theme).toBe('blue');
  if (false) {
    // @ts-expect-error The storage type is the persisted slice.
    storage.setItem('prefs', { state: { theme: 2 } });
  }
});

test('the replacer and the reviver reach the JSON storage of Zustand', () => {
  using store = openTemporary();
  const storage = createMMKVStorage<{ id: bigint }>(store, {
    replacer: (_, value) => typeof value === 'bigint' ? String(value) : value,
    reviver: (key, value) => key === 'id' ? BigInt(String(value)) : value,
  });
  storage.setItem('user', { state: { id: 17n } });
  expect(storage.getItem('user')).toStrictEqual({ state: { id: 17n } });
});

test('rejection logs only the key and leaves in-memory state under Zustand control', () => {
  using store = openTemporary({ itemSizeLimit: 128 });
  const rejected: string[] = [];
  const prefs = createStore<Saved>()(persist(() => ({ theme: 'system' }), {
    name: 'prefs',
    storage: createMMKVStorage(store, { prefix: 'app:', onWriteRejected: (key) => rejected.push(key) }),
  }));
  prefs.setState({ theme: 'dark' });
  const attempted = 'private'.repeat(128);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  prefs.setState({ theme: attempted });
  expect(prefs.getState().theme).toBe(attempted);
  expect(store.getJSON('app:prefs')).toStrictEqual({ state: { theme: 'dark' }, version: 0 });
  expect(rejected).toStrictEqual(['prefs']);
  expect(warn.mock.calls).toStrictEqual([['[mhkv-zustand] MMKV rejected setItem for key "prefs"']]);
});
