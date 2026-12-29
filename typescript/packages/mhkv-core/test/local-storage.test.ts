import { expect, test, vi } from 'vitest';
import { rawWith } from '../../../test-support/raw.js';
import { createLocalStorage, createMHKV } from '../src/index.js';

const { openTemporary } = createMHKV(rawWith());

test('a localStorage view shares native string keys and distinguishes empty and missing values', () => {
  using store = openTemporary();
  const storage: Storage = createLocalStorage(store);
  expect(storage.getItem('missing')).toBeNull();
  expect(storage.key(0)).toBeNull();
  storage.setItem('empty', '');
  expect(storage.getItem('empty')).toBe('');
  expect(store.getString('empty')).toBe('');
  store.setString('色', 'blue');
  expect(storage.getItem('色')).toBe('blue');
  expect(storage.length).toBe(2);
  expect(new Set([storage.key(0), storage.key(1)])).toStrictEqual(new Set(['empty', '色']));
  expect(storage.key(-1)).toBeNull();
  expect(storage.key(2)).toBeNull();
  storage.setItem('色', 'green');
  expect(storage.length).toBe(2);
  expect(store.getString('色')).toBe('green');
  storage.removeItem('色');
  expect(storage.getItem('色')).toBeNull();
  storage.clear();
  expect(store.count).toBe(0);
});

test('a literal prefix scopes reads, enumeration and clear to one storage area', () => {
  using store = openTemporary();
  const storage = createLocalStorage(store, { prefix: 'ui:' });
  const other = createLocalStorage(store, { prefix: 'ui2:' });
  store.setInt32('ui', 42);
  other.setItem('theme', 'dark');
  expect(storage.getItem('theme')).toBeNull();
  storage.setItem('theme', 'light');
  storage.setItem('', 'empty key');
  expect(store.getString('ui:theme')).toBe('light');
  expect(storage.length).toBe(2);
  expect(new Set([storage.key(0), storage.key(1)])).toStrictEqual(new Set(['theme', '']));
  storage.clear();
  expect(storage.length).toBe(0);
  expect(other.getItem('theme')).toBe('dark');
  expect(store.getInt32('ui')).toBe(42);
});

test('a rejected write warns without disclosing the value or aliasing a truncated key', () => {
  using store = openTemporary();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const rejected: string[] = [];
  const storage = createLocalStorage(store, { onWriteRejected: (key) => rejected.push(key) });
  storage.removeItem('missing');
  storage.setItem('a', 'saved');
  storage.setItem('a\0b', 'private');
  storage.setItem('a', 'private\0value');
  storage.removeItem('a\0b');
  expect(storage.getItem('a\0b')).toBeNull();
  expect(storage.getItem('a')).toBe('saved');
  expect(() => createLocalStorage(store, { prefix: 'a\0' })).toThrow(TypeError);
  store.close();
  storage.setItem('closed', 'private');
  expect(storage.getItem('closed')).toBeNull();
  expect(rejected).toStrictEqual(['a\0b', 'a', 'closed']);
  expect(warn).toHaveBeenCalledTimes(3);
  expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('private'));
});
