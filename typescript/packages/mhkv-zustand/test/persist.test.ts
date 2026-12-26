import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalStorage, openTemporary } from 'node-mhkv';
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
  assert.equal(prefs.persist.hasHydrated(), true);
  assert.equal(prefs.getState().theme, 'dark');
  prefs.setState({ transient: true });
  prefs.getState().choose('light');
  assert.deepEqual(standard.getItem('prefs'), { state: { theme: 'light' }, version: 0 });

  standard.setItem('prefs', { state: { theme: 'blue' }, version: 0 });
  assert.equal(prefs.getState().theme, 'light');
  await prefs.persist.rehydrate();
  assert.equal(prefs.getState().theme, 'blue');
  assert.equal(prefs.getState().transient, true);
  prefs.persist.clearStorage();
  assert.equal(store.contains('prefs'), false);
  assert.equal(prefs.getState().theme, 'blue');
  if (false) {
    // @ts-expect-error The storage type is the persisted slice.
    storage.setItem('prefs', { state: { theme: 2 } });
  }
});

test('Zustand migrates and rewrites versioned data inside the chosen prefix', () => {
  using store = openTemporary();
  store.setString('prefs', 'unrelated');
  store.setJSON('app:prefs', { state: { dark: true }, version: 1 });
  const prefs = createStore<Saved>()(persist(
    () => ({ theme: 'system' }),
    {
      name: 'prefs',
      version: 2,
      storage: createMMKVStorage<Saved>(store, { prefix: 'app:' }),
      migrate: (state, version) => {
        assert.equal(version, 1);
        assert.deepEqual(state, { dark: true });
        return { theme: 'dark' };
      },
    },
  ));
  assert.equal(prefs.getState().theme, 'dark');
  assert.deepEqual(store.getJSON('app:prefs'), { state: { theme: 'dark' }, version: 2 });
  prefs.persist.clearStorage();
  assert.equal(store.contains('app:prefs'), false);
  assert.equal(store.getString('prefs'), 'unrelated');
});

test('custom JSON handling and malformed data follow Zustand conventions', () => {
  using store = openTemporary();
  const storage = createMMKVStorage<{ id: bigint }>(store, {
    replacer: (_, value) => typeof value === 'bigint' ? String(value) : value,
    reviver: (key, value) => key === 'id' ? BigInt(String(value)) : value,
  });
  storage.setItem('user', { state: { id: 17n } });
  assert.deepEqual(storage.getItem('user'), { state: { id: 17n } });
  store.setString('user', '{');
  let error: unknown;
  const user = createStore<{ id: bigint }>()(persist(() => ({ id: 0n }), {
    name: 'user',
    storage,
    onRehydrateStorage: () => (_, cause) => { error = cause; },
  }));
  assert.ok(error instanceof SyntaxError);
  assert.equal(user.getState().id, 0n);
});

test('rejection logs only the key and leaves in-memory state under Zustand control', () => {
  using store = openTemporary({ itemSizeLimit: 128 });
  const warnings: string[] = [];
  const rejected: string[] = [];
  const prefs = createStore<Saved>()(persist(() => ({ theme: 'system' }), {
    name: 'prefs',
    storage: createMMKVStorage(store, { onWriteRejected: (key) => rejected.push(key) }),
  }));
  prefs.setState({ theme: 'dark' });
  const attempted = 'private'.repeat(128);
  store.log.setHandler((message) => {
    if (message.file === 'mhkv-zustand') warnings.push(message.text);
  });
  try {
    prefs.setState({ theme: attempted });
    assert.equal(prefs.getState().theme, attempted);
    assert.deepEqual(store.getJSON('prefs'), { state: { theme: 'dark' }, version: 0 });
    assert.deepEqual(rejected, ['prefs']);
    assert.deepEqual(warnings, ['MMKV rejected setItem for key "prefs"']);
  } finally {
    store.log.setHandler(null);
  }
});
