import { openTemporary } from 'node-mhkv';
import { expect, test } from 'vitest';
import { codingError } from './coding-error.js';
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
    expect(store.get(settings)).toBeUndefined();
    expect(store.set(settings, sample)).toBe(true);
    expect([...store.keys].sort()).toStrictEqual([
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
    expect(store.getString('settings.theme')).toBe('dark');
    expect(store.getDouble('settings.fontSize')).toBe(14);
    expect(store.getBoolean('settings.sync.isEnabled')).toBe(true);
    expect(store.getString('settings.sync.at')).toBe('1970-01-01T00:00:00.005Z');
    expect(store.getString('settings.openedAt')).toBe('1970-01-01T00:00:00.007Z');
    expect(store.getString('settings.tags')).toBe('["a","b"]');
    expect(store.getInt64('settings.launches')).toBe(2n ** 60n);
    expect(store.getBytes('settings.icon')).toStrictEqual(new Uint8Array([1, 2]));
    expect(store.getString('settings.nickname')).toBe('blob');
    expect(store.getDouble('settings.maybe.a')).toBe(1);
    // These take both null and a missing value, which JSON tells apart.
    expect(store.getString('settings.note')).toBe('null');
    expect(store.getString('settings.either')).toBe('{"a":3}');
    expect(store.get(settings)).toStrictEqual(sample);
  });

  test('a missing or null field has no key, and is read as it was written', () => {
    using store = openTemporary();
    store.set(settings, sample);
    expect(store.set(settings, smallest)).toBe(true);
    expect([...store.keys].sort()).toStrictEqual([
      'settings.fontSize',
      'settings.launches',
      'settings.openedAt',
      'settings.sync.isEnabled',
      'settings.tags',
    ]);
    const read = store.get(settings);
    expect(read).toStrictEqual(smallest);
    expect(read && 'note' in read).toBe(false);

    store.remove('settings.fontSize');
    expect(store.get(settings)?.fontSize).toBe(16);
  });

  test('each field has a key of its own', () => {
    using store = openTemporary();
    const { fields } = settings;
    expect(store.get(fields.theme)).toBeUndefined();
    expect(store.get(fields.fontSize)).toBe(16);
    expect(fields.fontSize.defaultValue).toBe(16);
    expect(store.get(fields.sync.at)).toBeNull();
    expect(store.get(fields.nickname)).toBeNull();
    expect(store.get(fields.note)).toBeUndefined();
    expect(store.get(fields.launches)).toBeUndefined();

    expect(store.set(fields.sync.at, new Date(9))).toBe(true);
    expect(store.getString('settings.sync.at')).toBe('1970-01-01T00:00:00.009Z');
    expect(store.get(fields.sync.at)).toStrictEqual(new Date(9));
    expect(store.update(fields.sync.at, () => null)).toBe(true);
    expect(store.contains('settings.sync.at')).toBe(false);
    expect(store.update(fields.fontSize, (size) => size + 1)).toBe(true);
    expect(store.getDouble('settings.fontSize')).toBe(17);
    store.set(fields.note, null);
    expect(store.get(fields.note)).toBeNull();

    store.removeAll();
    store.set(settings, smallest);
    store.set(fields.maybe.a, 5);
    store.set(fields.nothing.a, 6);
    expect(store.get(settings)).toStrictEqual({ ...smallest, maybe: { a: 5 }, nothing: { a: 6 } });
  });

  test('nothing is written unless every field can be read again', () => {
    using store = openTemporary();
    store.set(settings, sample);

    const invalid: SettingsValue = { ...sample, theme: 'light', fontSize: 0 };
    expect(() => store.set(settings, invalid)).toThrow(codingError({ key: 'settings', operation: 'encode' }));
    expect(() => store.set(settings.fields.fontSize, 0)).toThrow(codingError({ key: 'settings.fontSize', operation: 'encode' }));
    expect(store.get(settings)).toStrictEqual(sample);

    // Some fields are there and a required one is not.
    store.remove('settings.tags');
    expect(() => store.get(settings)).toThrow(codingError({ key: 'settings', operation: 'decode' }));
    store.setDouble('settings.fontSize', 0);
    expect(() => store.get(settings.fields.fontSize)).toThrow(codingError({ key: 'settings.fontSize', operation: 'decode' }));
  });
}
