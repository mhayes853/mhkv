import { expect, test } from 'vitest';
import { rawWith } from '../../../test-support/raw.js';
import { createMHKV, Key, KeyCodingError, Mode } from '../src/index.js';

const { openTemporary } = createMHKV(rawWith());

test('snapshots select named values under one lock and coalesce pending reads', async () => {
  using store = openTemporary({ mode: Mode.MULTI_PROCESS });
  const keys = { name: Key.string('user.name'), score: Key.double('score', { default: 0 }) };
  const snapshots = store.snapshots(keys)[Symbol.asyncIterator]();
  expect(await snapshots.next()).toStrictEqual({ done: false, value: { name: undefined, score: 0 } });
  store.setString('unrelated', 'ignored');
  const pending = snapshots.next();
  store.withExclusiveLock((s) => {
    s.set(keys.name, 'A');
    s.set(keys.score, 1);
  });
  expect((await pending).value).toStrictEqual({ name: 'A', score: 1 });
  store.set(keys.score, 2);
  store.set(keys.score, 3);
  expect((await snapshots.next()).value).toStrictEqual({ name: 'A', score: 3 });
  store.suspend();
  expect(store.snapshot(keys)).toStrictEqual({ locked: false });
  const resumed = snapshots.next();
  store.resume();
  expect((await resumed).value).toStrictEqual({ name: 'A', score: 3 });
  store.close();
  expect((await snapshots.next()).done).toBe(true);
  expect(store.snapshot(keys)).toStrictEqual({ locked: false });
});

test('valueResults survives a failed decode, while snapshots throw and release their subscription', async () => {
  using store = openTemporary();
  const key = Key.json<number>('count');
  store.setString('count', '{');
  const results = store.valueResults(key)[Symbol.asyncIterator]();
  const failure = (await results.next()).value;
  expect(failure.ok).toBe(false);
  expect(failure.error).toBeInstanceOf(KeyCodingError);
  const snapshots = store.snapshots({ key })[Symbol.asyncIterator]();
  expect(() => store.snapshot({ key })).toThrow(KeyCodingError);
  await expect(snapshots.next()).rejects.toThrow(KeyCodingError);
  store.set(key, 2);
  expect((await snapshots.next()).done).toBe(true);
  expect((await results.next()).value).toStrictEqual({ ok: true, value: 2 });
  store.remove(key);
  expect((await results.next()).value).toStrictEqual({ ok: true, value: undefined });
  store.close();
  expect((await results.next()).done).toBe(true);
});

test('aborting snapshots clears a pending value and wakes a waiting reader', async () => {
  using store = openTemporary();
  const controller = new AbortController();
  const source = store.snapshots({ key: Key.string('key') }, { signal: controller.signal });
  const first = source[Symbol.asyncIterator]();
  const second = source[Symbol.asyncIterator]();
  await first.next();
  const waiting = first.next();
  controller.abort();
  expect((await waiting).done).toBe(true);
  expect((await second.next()).done).toBe(true);
  expect((await source[Symbol.asyncIterator]().next()).done).toBe(true);
});
