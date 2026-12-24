import assert from 'node:assert/strict';
import test from 'node:test';
import { Key, KeyCodingError } from 'mhkv-core';
import { openTemporary } from 'node-mhkv';
import * as v from 'valibot';
import { valibotKey } from '../src/index.js';

const Session = v.object({
  user: v.string(),
  at: v.pipe(
    v.string(),
    v.isoTimestamp(),
    v.transform((text) => new Date(text)),
  ),
});

function codingErrorFrom(body: () => unknown): KeyCodingError {
  try {
    body();
  } catch (error) {
    assert.ok(error instanceof KeyCodingError, String(error));
    return error;
  }
  throw new assert.AssertionError({ message: 'expected a KeyCodingError' });
}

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

  assert.deepEqual(store.get(settings), { fontSize: 14, theme: 'light' });
  assert.equal(store.update(settings, (s) => ({ ...s, theme: 'dark' as const })), true);
  assert.deepEqual(store.getJSON('settings'), { fontSize: 14, theme: 'dark' });
  store.setString('settings', '{"theme":"dark"}');
  assert.deepEqual(store.get(settings), { fontSize: 14, theme: 'dark' });
});

test('encode turns an output back into an input', () => {
  using store = openTemporary();
  const value = { user: 'blob', at: new Date(5) };
  const json = '{"user":"blob","at":"1970-01-01T00:00:00.005Z"}';

  const session = valibotKey('session', Session, {
    encode: (s) => ({ ...s, at: s.at.toISOString() }),
  });
  assert.equal(store.set(session, value), true);
  assert.equal(store.getString('session'), json);
  assert.deepEqual(store.get(session), value);

  // The parser of a schema for the other direction is such a function too.
  const Encoded = v.object({
    user: v.string(),
    at: v.pipe(
      v.date(),
      v.transform((date) => date.toISOString()),
    ),
  });
  const parsed = valibotKey('parsed', Session, { encode: v.parser(Encoded), default: value });
  assert.deepEqual(store.get(parsed), value);
  assert.equal(store.set(parsed, value), true);
  assert.equal(store.getString('parsed'), json);

  // Valid as a Date, and not as what is stored.
  const bad = valibotKey('bad', Session, { encode: (s) => ({ ...s, at: 'now' }) });
  assert.ok(codingErrorFrom(() => store.set(bad, value)).cause instanceof v.ValiError);
  assert.equal(store.contains('bad'), false);

  // @ts-expect-error A Date is not what the schema reads, so `encode` is required.
  valibotKey('session', Session);
  // @ts-expect-error The same, with a default.
  valibotKey('session', Session, { default: value });
});

test('an invalid value is not stored, and does not read as the default', () => {
  using store = openTemporary();
  const count = valibotKey('count', v.pipe(v.number(), v.minValue(0)), { default: 0 });
  store.set(count, 3);

  const encodeError = codingErrorFrom(() => store.set(count, -1));
  assert.equal(encodeError.operation, 'encode');
  assert.ok(encodeError.cause instanceof v.ValiError);
  // Valibot takes Infinity as a number, and JSON would store null.
  codingErrorFrom(() => store.set(count, Infinity));
  assert.equal(store.get(count), 3);

  store.setString('count', '-1');
  assert.equal(codingErrorFrom(() => store.get(count)).operation, 'decode');
  store.setString('count', '{');
  assert.ok(codingErrorFrom(() => store.get(count)).cause instanceof SyntaxError);
});

test('a plain key stores its own type, which other readers see', () => {
  using store = openTemporary();
  const theme = valibotKey(Key.string('theme'), v.picklist(['light', 'dark']), {
    default: 'light',
  });
  assert.equal(store.get(theme), 'light');
  assert.equal(store.set(theme, 'dark'), true);
  assert.equal(store.getString('theme'), 'dark');
  codingErrorFrom(() => store.set(theme, 'pink' as never));

  const cents = valibotKey(
    Key.double('price'),
    v.pipe(
      v.number(),
      v.transform((n) => n * 100),
    ),
    { encode: (n) => n / 100 },
  );
  assert.equal(store.set(cents, 500), true);
  assert.equal(store.getDouble('price'), 5);
  assert.equal(store.get(cents), 500);

  // @ts-expect-error A number cannot be stored in a string key.
  valibotKey(Key.string('n'), v.number());
  // @ts-expect-error JSON does not hold a Date.
  valibotKey('at', v.object({ at: v.date() }));
  // @ts-expect-error Reads and writes are synchronous.
  valibotKey('later', v.pipeAsync(v.string(), v.checkAsync(async () => true)));
});
