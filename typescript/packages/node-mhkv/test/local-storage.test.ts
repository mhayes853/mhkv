import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalStorage, openTemporary } from '../src/index.js';

test('a localStorage view shares native string keys and distinguishes empty and missing values', () => {
  using store = openTemporary();
  const storage: Storage = createLocalStorage(store);
  assert.equal(storage.getItem('missing'), null);
  assert.equal(storage.key(0), null);
  storage.setItem('empty', '');
  assert.equal(storage.getItem('empty'), '');
  assert.equal(store.getString('empty'), '');
  store.setString('色', 'blue');
  assert.equal(storage.getItem('色'), 'blue');
  assert.equal(storage.length, 2);
  assert.deepEqual(new Set([storage.key(0), storage.key(1)]), new Set(['empty', '色']));
  assert.equal(storage.key(-1), null);
  assert.equal(storage.key(2), null);
  storage.setItem('色', 'green');
  assert.equal(storage.length, 2);
  assert.equal(store.getString('色'), 'green');
  storage.removeItem('色');
  assert.equal(storage.getItem('色'), null);
  storage.clear();
  assert.equal(store.count, 0);
});

test('a literal prefix scopes reads, enumeration and clear to one storage area', () => {
  using store = openTemporary();
  const storage = createLocalStorage(store, { prefix: 'ui:' });
  const other = createLocalStorage(store, { prefix: 'ui2:' });
  store.setInt32('ui', 42);
  other.setItem('theme', 'dark');
  assert.equal(storage.getItem('theme'), null);
  storage.setItem('theme', 'light');
  storage.setItem('', 'empty key');
  assert.equal(store.getString('ui:theme'), 'light');
  assert.equal(storage.length, 2);
  assert.deepEqual(new Set([storage.key(0), storage.key(1)]), new Set(['theme', '']));
  storage.clear();
  assert.equal(storage.length, 0);
  assert.equal(other.getItem('theme'), 'dark');
  assert.equal(store.getInt32('ui'), 42);
});

test('a rejected write warns without disclosing the value or aliasing a truncated key', (t) => {
  using store = openTemporary();
  const warn = t.mock.method(console, 'warn', () => {});
  const rejected: string[] = [];
  const storage = createLocalStorage(store, { onWriteRejected: (key) => rejected.push(key) });
  storage.removeItem('missing');
  storage.setItem('a', 'saved');
  storage.setItem('a\0b', 'private');
  storage.setItem('a', 'private\0value');
  storage.removeItem('a\0b');
  assert.equal(storage.getItem('a\0b'), null);
  assert.equal(storage.getItem('a'), 'saved');
  assert.throws(() => createLocalStorage(store, { prefix: 'a\0' }), TypeError);
  store.close();
  storage.setItem('closed', 'private');
  assert.equal(storage.getItem('closed'), null);
  assert.deepEqual(rejected, ['a\0b', 'a', 'closed']);
  assert.equal(warn.mock.callCount(), 3);
  for (const call of warn.mock.calls) assert.doesNotMatch(String(call.arguments), /private/);
});
