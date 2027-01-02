import { expect, test } from 'vitest';
import { failsWith } from '../../../test-support/binding/index.js';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { Mode, openTemporary } from '../src/index.js';

test('an idle store reclaims space only when it was asked to', async () => {
  using idle = openTemporary({ compaction: { opportunisticAfterMs: 10 } });
  using onDemand = openTemporary({ compaction: 'on-demand' });

  // Overwriting one value fills most of the file with space that can be reclaimed.
  const size = idle.byteSize;
  for (const store of [idle, onDemand]) {
    for (let byte = 0; byte < 5; byte++) {
      expect(store.setBytes('key', new Uint8Array(Math.floor(size / 6)).fill(byte))).toBe(true);
    }
    expect(store.usedByteSize).toBeGreaterThan(size / 2);
  }

  const limit = Date.now() + 10_000;
  while (idle.usedByteSize > size / 2 && Date.now() < limit) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(idle.usedByteSize).toBeLessThan(size / 2);
  expect(idle.byteSize).toBe(size);
  expect(idle.getBytes('key')).toStrictEqual(new Uint8Array(Math.floor(size / 6)).fill(4));
  expect(onDemand.usedByteSize).toBeGreaterThan(size / 2);
});

test('an invalid externalChanges or compaction fails the open', () => {
  const invalid = [
    { externalChanges: { pollingEveryMs: 0 } },
    { externalChanges: { pollingEveryMs: -5, notifications: false } },
    { externalChanges: { pollingEveryMs: Infinity } },
    { externalChanges: 'sometimes' as never },
    { compaction: { opportunisticAfterMs: 0 } },
    { compaction: { opportunisticAfterMs: NaN } },
    { compaction: 'sometimes' as never },
  ];
  for (const options of invalid) {
    expect(
      () => openTemporary({ mode: Mode.MULTI_PROCESS, ...options }),
      JSON.stringify(options),
    ).toThrow(failsWith('invalid-argument'));
  }
  using store = openTemporary({ compaction: 'opportunistic', externalChanges: 'default' });
  expect(store.setString('name', 'blob')).toBe(true);
});

test('sync() works on an open store only, and backing up on one that is not suspended', () => {
  using store = openTemporary({ mode: Mode.MULTI_PROCESS });
  store.setString('key', 'value');
  store.sync();
  store.suspend();
  expect(store.isSuspended).toBe(true);
  expect(() => store.backUp(temporaryDirectory())).toThrow(failsWith('store-is-suspended'));
  store.resume();
  expect(store.isSuspended).toBe(false);
  expect(store.getString('key')).toBe('value');
  store.close();
  expect(() => store.sync()).toThrow(failsWith('store-is-closed'));
});
