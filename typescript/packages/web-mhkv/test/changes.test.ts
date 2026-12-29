import { expect, test } from 'vitest';
import { type ChangeBatch, Key, Mode } from '../src/index.js';
import { FakeBrowser } from './support/browser.js';

const options = { directory: '/mmkv', mode: Mode.SINGLE_PROCESS, id: 'shared' };

/** What a batch says changed, as one value to compare. */
const summary = (batch: ChangeBatch): string =>
  batch.kind === 'whole-store' ? batch.reason : `${batch.kind}:${batch.keys.join(',')}`;

test('a handle hears of changes made through another on the same files', async () => {
  const mhkv = await new FakeBrowser().load();
  using first = mhkv.open(options);
  using second = mhkv.open(options);
  const heard: unknown[] = [];
  const subscription = first.subscribe((batch) =>
    heard.push([
      summary(batch),
      batch.isExternal,
      batch.getString('user.name'),
      batch.hasChangeCandidate('user.name'),
      batch.hasChangeCandidate('user'),
      batch.hasChangeCandidatesUnder('user'),
      batch.hasChangeCandidatesUnder('user', { separator: '/' }),
    ]),
  );
  second.setString('user.name', 'blob');
  expect(first.getString('user.name')).toBe('blob');
  expect(heard).toStrictEqual([
    ['local-keys:user.name', false, 'blob', true, false, true, false],
  ]);
  subscription.cancel();
  subscription.cancel();
  second.setString('user.name', 'later');
  expect(heard).toHaveLength(1);
});

test('listeners of a key and of a prefix hear only of theirs', async () => {
  const mhkv = await new FakeBrowser().load();
  using store = mhkv.openTemporary();
  const heard: string[] = [];
  using _key = store.subscribeKey('user.name', () => heard.push('key'));
  using _under = store.subscribeUnder('user', () => heard.push('under'));
  store.setString('other', '');
  store.setString('user.email', '');
  store.setString('user.name', '');
  expect(heard.sort()).toStrictEqual(['key', 'under', 'under']);
});

test('a listener can cancel itself, write, and throw', async () => {
  const mhkv = await new FakeBrowser().load();
  using store = mhkv.openTemporary();
  let calls = 0;
  const once = store.subscribe(() => {
    calls++;
    once.cancel();
    store.setString('from the listener', 'x'.repeat(100_000));
  });
  using _throws = store.subscribe(() => {
    throw new Error('dropped');
  });
  expect(store.setString('a', '1')).toBe(true);
  expect(store.setString('b', '2')).toBe(true);
  expect(calls).toBe(1);
  expect(store.getString('from the listener')).toHaveLength(100_000);
});

test('a store closed with listeners attached ends them', async () => {
  const mhkv = await new FakeBrowser().load();
  const store = mhkv.open(options);
  const heard: string[] = [];
  const subscription = store.subscribe((batch) => heard.push(summary(batch)));
  const changes = store.changes()[Symbol.asyncIterator]();
  const values = store.values(Key.string('key', { default: 'none' }))[Symbol.asyncIterator]();
  expect(await values.next()).toStrictEqual({ done: false, value: 'none' });
  store.close();
  expect(heard).toStrictEqual(['closed']);
  expect(summary((await changes.next()).value)).toBe('closed');
  expect((await changes.next()).done).toBe(true);
  expect((await values.next()).done).toBe(true);
  subscription.cancel();
});
