import { Key } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import * as v from 'valibot';
import { expect, test } from 'vitest';
import { codingError } from '../../../test-support/coding-error.js';
import { valibotKey } from '../src/index.js';

const Session = v.object({
  user: v.string(),
  at: v.pipe(
    v.string(),
    v.isoTimestamp(),
    v.transform((text) => new Date(text)),
  ),
});

test('a schema is stored as its input, with fields added since filled in', () => {
  using store = openTemporary();
  const settings = valibotKey(
    'settings',
    v.object({
      fontSize: v.optional(v.pipe(v.number(), v.minValue(1)), 14),
      theme: v.picklist(['light', 'dark']),
    }),
    { default: { fontSize: 14, theme: 'light' } },
  );

  expect(store.get(settings)).toStrictEqual({ fontSize: 14, theme: 'light' });
  expect(store.update(settings, (s) => ({ ...s, theme: 'dark' }))).toBe(true);
  expect(store.getJSON('settings')).toStrictEqual({ fontSize: 14, theme: 'dark' });
  store.setString('settings', '{"theme":"dark"}');
  expect(store.get(settings)).toStrictEqual({ fontSize: 14, theme: 'dark' });
});

test('encode turns an output back into an input', () => {
  using store = openTemporary();
  const value = { user: 'blob', at: new Date(5) };
  const json = '{"user":"blob","at":"1970-01-01T00:00:00.005Z"}';

  const session = valibotKey('session', Session, {
    encode: (s) => ({ ...s, at: s.at.toISOString() }),
  });
  expect(store.set(session, value)).toBe(true);
  expect(store.getString('session')).toBe(json);
  expect(store.get(session)).toStrictEqual(value);

  // The parser of a schema for the other direction is such a function too.
  const Encoded = v.object({
    user: v.string(),
    at: v.pipe(
      v.date(),
      v.transform((date) => date.toISOString()),
    ),
  });
  const parsed = valibotKey('parsed', Session, { encode: v.parser(Encoded), default: value });
  expect(store.get(parsed)).toStrictEqual(value);
  expect(store.set(parsed, value)).toBe(true);
  expect(store.getString('parsed')).toBe(json);

  // Valid as a Date, and not as what is stored.
  const bad = valibotKey('bad', Session, { encode: (s) => ({ ...s, at: 'now' }) });
  expect(() => store.set(bad, value)).toThrow(codingError({ cause: expect.any(v.ValiError) }));
  expect(store.contains('bad')).toBe(false);

  // @ts-expect-error A Date is not what the schema reads, so `encode` is required.
  valibotKey('session', Session);
  // @ts-expect-error The same, with a default.
  valibotKey('session', Session, { default: value });
});

test('an invalid value is turned away with the ValiError', () => {
  using store = openTemporary();
  const count = valibotKey('count', v.pipe(v.number(), v.minValue(0)));
  const valiError = expect.any(v.ValiError);
  expect(() => store.set(count, -1)).toThrow(codingError({ operation: 'encode', cause: valiError }));
  store.setString('count', '-1');
  expect(() => store.get(count)).toThrow(codingError({ operation: 'decode', cause: valiError }));
});

test('a plain key stores its own type, which other readers see', () => {
  using store = openTemporary();
  const theme = valibotKey(Key.string('theme'), v.picklist(['light', 'dark']), {
    default: 'light',
  });
  expect(store.get(theme)).toBe('light');
  expect(store.set(theme, 'dark')).toBe(true);
  expect(store.getString('theme')).toBe('dark');

  const cents = valibotKey(
    Key.double('price'),
    v.pipe(
      v.number(),
      v.transform((n) => n * 100),
    ),
    { encode: (n) => n / 100 },
  );
  expect(store.set(cents, 500)).toBe(true);
  expect(store.getDouble('price')).toBe(5);
  expect(store.get(cents)).toBe(500);

  // @ts-expect-error A number cannot be stored in a string key.
  valibotKey(Key.string('n'), v.number());
  // @ts-expect-error JSON does not hold a Date.
  valibotKey('at', v.object({ at: v.date() }));
  // @ts-expect-error Reads and writes are synchronous.
  valibotKey('later', v.pipeAsync(v.string(), v.checkAsync(async () => true)));
});
