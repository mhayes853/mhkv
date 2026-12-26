import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyCodingError } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import type { SettingsKey, SettingsValue } from './settings.js';

const sample: SettingsValue = {
  theme: 'dark',
  fontSize: 14,
  sync: { isEnabled: true, at: new Date(5) },
  openedAt: new Date(7),
  tags: ['a', 'b'],
  launches: 2n ** 60n,
  icon: new Uint8Array([1, 2]),
  nickname: 'blob',
  note: null,
  maybe: { a: 1 },
  nothing: { a: 2 },
  either: { a: 3 },
};

/** An object with nothing but what its schema requires. */
const smallest: SettingsValue = {
  fontSize: 14,
  sync: { isEnabled: false, at: null },
  openedAt: new Date(7),
  tags: [],
  launches: 0n,
  nickname: null,
  nothing: null,
};

/**
 * Tests that an adapter describes the schemas of its library, and runs them both ways. `settings` is
 * a key that it makes for a `SettingsValue`, under the prefix `settings`. That it compiles tests the
 * types of the fields.
 */
export function testFieldsAdapter(settings: SettingsKey): void {
  test('each field is stored under its own key, in the type Swift and React Native use', () => {
    using store = openTemporary();
    assert.equal(store.get(settings), undefined);
    assert.equal(store.set(settings, sample), true);
    assert.deepEqual([...store.keys].sort(), [
      'settings.either',
      'settings.fontSize',
      'settings.icon',
      'settings.launches',
      'settings.maybe.a',
      'settings.nickname',
      'settings.note',
      'settings.nothing.a',
      'settings.openedAt',
      'settings.sync.at',
      'settings.sync.isEnabled',
      'settings.tags',
      'settings.theme',
    ]);
    assert.equal(store.getString('settings.theme'), 'dark');
    assert.equal(store.getDouble('settings.fontSize'), 14);
    assert.equal(store.getBoolean('settings.sync.isEnabled'), true);
    assert.equal(store.getString('settings.sync.at'), '1970-01-01T00:00:00.005Z');
    assert.equal(store.getString('settings.openedAt'), '1970-01-01T00:00:00.007Z');
    assert.equal(store.getString('settings.tags'), '["a","b"]');
    assert.equal(store.getInt64('settings.launches'), 2n ** 60n);
    assert.deepEqual(store.getBytes('settings.icon'), new Uint8Array([1, 2]));
    assert.equal(store.getString('settings.nickname'), 'blob');
    assert.equal(store.getDouble('settings.maybe.a'), 1);
    // These take both null and a missing value, which JSON tells apart.
    assert.equal(store.getString('settings.note'), 'null');
    assert.equal(store.getString('settings.either'), '{"a":3}');
    assert.deepEqual(store.get(settings), sample);
  });

  test('a missing or null field has no key, and is read as it was written', () => {
    using store = openTemporary();
    store.set(settings, sample);
    assert.equal(store.set(settings, smallest), true);
    assert.deepEqual([...store.keys].sort(), [
      'settings.fontSize',
      'settings.launches',
      'settings.openedAt',
      'settings.sync.isEnabled',
      'settings.tags',
    ]);
    const read = store.get(settings);
    assert.deepEqual(read, smallest);
    assert.equal(read && 'note' in read, false);

    store.remove('settings.fontSize');
    assert.equal(store.get(settings)?.fontSize, 16);
  });

  test('each field has a key of its own', () => {
    using store = openTemporary();
    const { fields } = settings;
    assert.equal(store.get(fields.theme), undefined);
    assert.equal(store.get(fields.fontSize), 16);
    assert.equal(fields.fontSize.defaultValue, 16);
    assert.equal(store.get(fields.sync.at), null);
    assert.equal(store.get(fields.nickname), null);
    assert.equal(store.get(fields.note), undefined);
    assert.equal(store.get(fields.launches), undefined);

    assert.equal(store.set(fields.sync.at, new Date(9)), true);
    assert.equal(store.getString('settings.sync.at'), '1970-01-01T00:00:00.009Z');
    assert.deepEqual(store.get(fields.sync.at), new Date(9));
    assert.equal(store.update(fields.sync.at, () => null), true);
    assert.equal(store.contains('settings.sync.at'), false);
    assert.equal(store.update(fields.fontSize, (size) => size + 1), true);
    assert.equal(store.getDouble('settings.fontSize'), 17);
    store.set(fields.note, null);
    assert.equal(store.get(fields.note), null);

    store.removeAll();
    store.set(settings, smallest);
    store.set(fields.maybe.a, 5);
    store.set(fields.nothing.a, 6);
    assert.deepEqual(store.get(settings), { ...smallest, maybe: { a: 5 }, nothing: { a: 6 } });
  });

  test('nothing is written unless every field can be read again', () => {
    using store = openTemporary();
    store.set(settings, sample);
    const isError = (key: string, operation: string) => (error: unknown) =>
      error instanceof KeyCodingError && error.key === key && error.operation === operation;

    const invalid: SettingsValue = { ...sample, theme: 'light', fontSize: 0 };
    assert.throws(() => store.set(settings, invalid), isError('settings', 'encode'));
    assert.throws(
      () => store.set(settings.fields.fontSize, 0),
      isError('settings.fontSize', 'encode'),
    );
    assert.deepEqual(store.get(settings), sample);

    // Some fields are there and a required one is not.
    store.remove('settings.tags');
    assert.throws(() => store.get(settings), isError('settings', 'decode'));
    store.setDouble('settings.fontSize', 0);
    assert.throws(
      () => store.get(settings.fields.fontSize),
      isError('settings.fontSize', 'decode'),
    );
  });
}
