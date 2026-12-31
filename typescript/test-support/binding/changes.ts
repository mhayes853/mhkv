import { type ChangeBatch, Key, Mode } from 'mhkv-core';
import { expect, test } from 'vitest';
import type { LoadBinding } from './host.js';

/** What a batch says changed, as one value to compare. */
export const summary = (batch: ChangeBatch): string =>
  batch.kind === 'whole-store' ? batch.reason : `${batch.kind}:${batch.keys.join(',')}`;

/** Tests what every binding does to tell of changes. */
export function testChanges(load: LoadBinding): void {
  test('a handle hears of changes made through another on the same files', async () => {
    const { mhkv, newDirectory } = await load();
    const options = { directory: newDirectory(), mode: Mode.SINGLE_PROCESS, id: 'shared' };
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

  test('changes() keeps a restore that waits with other changes', async () => {
    const { mhkv, newDirectory } = await load();
    const backup = newDirectory();
    using store = mhkv.openTemporary();
    store.setString('a', 'backed up');
    store.backUp(backup);

    const iter = store.changes()[Symbol.asyncIterator]();
    store.setString('a', 'later');
    expect(store.restore(backup)).toBe(true);
    const local = await iter.next();
    expect(local.value.kind).toBe('local-keys');
    expect(local.value.keys).toStrictEqual(['a']);
    const restored = await iter.next();
    expect(restored.value.kind).toBe('whole-store');
    expect(restored.value.reason).toBe('restored-from-backup');
    expect(restored.value.keys).toStrictEqual([]);
    expect(restored.value.isExternal).toBe(false);
    expect(restored.value.getString('a')).toBe('backed up');
  });

  test('listeners of a key and of a prefix hear only of theirs', async () => {
    const { mhkv } = await load();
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
    const { mhkv } = await load();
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
    const { mhkv } = await load();
    const store = mhkv.openTemporary();
    const heard: unknown[] = [];
    const subscription = store.subscribe((batch) =>
      heard.push([summary(batch), batch.keys, batch.isExternal]),
    );
    const changes = store.changes()[Symbol.asyncIterator]();
    const values = store.values(Key.string('key', { default: 'none' }))[Symbol.asyncIterator]();
    expect(await values.next()).toStrictEqual({ done: false, value: 'none' });
    store.close();
    expect(heard).toStrictEqual([['closed', [], false]]);
    expect(summary((await changes.next()).value)).toBe('closed');
    expect((await changes.next()).done).toBe(true);
    expect((await values.next()).done).toBe(true);
    subscription.cancel();
  });
}
