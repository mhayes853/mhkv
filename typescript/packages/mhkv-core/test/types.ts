// Compiled with the tests and never run, since what matters is what the compiler accepts.
import {
  createMHKV,
  Key,
  type MHKVClient,
  type MHKVRaw,
  type MMKVKey,
  MMKVStore,
} from '../src/index.js';
import { createReactHooks } from '../src/react.js';

/** What an updater returns can have literals, and has to be of the key's type. */
export function updateLiterals(store: MMKVStore): void {
  type Settings = {
    theme: 'light' | 'dark';
    size: 1 | 2;
    tags: string[];
    kinds: ('a' | 'b')[];
    nested: { mode: 'x' | 'y' };
    pair: [number, 'p' | 'q'];
  };
  const settings = Key.json<Settings>('settings');
  const withDefault = Key.json('settings', { default: {} as Settings });
  const theme = Key.json<'light' | 'dark'>('theme', { default: 'light' });
  const name = Key.string('name', { default: '' });

  store.update(withDefault, (s) => ({ ...s, theme: 'dark', size: 2 }));
  store.update(withDefault, (s) => ({ ...s, nested: { ...s.nested, mode: 'y' }, pair: [1, 'p'] }));
  store.update(withDefault, (s) => ({ ...s, tags: [...s.tags, 't'], kinds: [...s.kinds, 'a'] }));
  store.update(settings, (s) => (s ? { ...s, theme: 'dark' } : undefined));
  store.update(theme, (t) => (t === 'dark' ? 'light' : 'dark'));
  store.update(name, () => 'a');

  // @ts-expect-error 'blue' is not a theme.
  store.update(withDefault, (s) => ({ ...s, theme: 'blue' }));
  // @ts-expect-error The other fields are missing.
  store.update(withDefault, () => ({ theme: 'dark' }));
  // @ts-expect-error A number is not a string.
  store.update(name, () => 1);
}

export const updateGeneric = <T>(store: MMKVStore, key: MMKVKey<T, true>, value: T): boolean =>
  store.update(key, () => value);

/** Every way to get a store says whether it has `sync()`, and code for any backend takes both. */
export function syncWhereItExists(raw: MHKVRaw, forAny: (client: MHKVClient<MMKVStore>) => void): void {
  const syncable = createMHKV(raw, { defaultDirectory: () => '/' });
  syncable.createMMKV().sync();
  syncable.openTemporary().withExclusiveLock((store) => store.sync());
  createReactHooks(syncable).useMMKV().sync();
  forAny(syncable);

  const other = createMHKV(raw, { storeClass: MMKVStore });
  // @ts-expect-error The backend cannot sync.
  other.createMMKV().sync();
  // @ts-expect-error The same store as outside of the block.
  other.openTemporary().withExclusiveLock((store) => store.sync());
  // @ts-expect-error The hook gives the stores of its backend.
  createReactHooks(other).useMMKV().sync();
  forAny(other);
}
