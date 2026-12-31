import { IDBObjectStore } from 'fake-indexeddb';
import { expect, test, vi } from 'vitest';
import { Mode, StorageInUseError } from '../src/index.js';
import { FakeBrowser } from './support/browser.js';

const options = { directory: '/mmkv', mode: Mode.SINGLE_PROCESS };

test('stores are there again after a reload', async () => {
  const browser = new FakeBrowser();
  const first = await browser.load();
  const store = first.open({ ...options, id: 'kept' });
  store.setString('name', 'blob');
  store.setBytes('large', new Uint8Array(300_000).fill(7));
  first.createMMKV().set('compatible', true);
  await first.close();

  const second = await browser.load();
  using reopened = second.open({ ...options, id: 'kept' });
  expect(reopened.getString('name')).toBe('blob');
  expect(reopened.getBytes('large')).toStrictEqual(new Uint8Array(300_000).fill(7));
  expect(second.createMMKV().getBoolean('compatible')).toBe(true);
  expect(second.existsMMKV('kept')).toBe(true);
});

test('a backup, and the one that replaces it, are there after a reload', async () => {
  const browser = new FakeBrowser();
  for (const value of ['first', 'second']) {
    const mhkv = await browser.load();
    const store = mhkv.createMMKV();
    store.setString('key', value);
    store.backUp('/backup');
    store.setString('key', 'later');
    await mhkv.close();

    const next = await browser.load();
    const reopened = next.createMMKV();
    expect(reopened.getString('key')).toBe('later');
    expect(reopened.restore('/backup')).toBe(true);
    expect(reopened.getString('key')).toBe(value);
    await next.close();
  }
});

test('a store that grew and shrank between saves is there as it was last', async () => {
  const browser = new FakeBrowser();
  for (let round = 0; round < 6; round++) {
    const mhkv = await browser.load();
    const store = mhkv.open({ ...options, id: 'sizes' });
    if (round > 0) expect(store.getInt32('round')).toBe(round - 1);
    store.setBytes('large', new Uint8Array(100_000 * (round + 1)).fill(round));
    if (round % 2 === 0) await mhkv.flush();
    store.remove('large');
    store.trim();
    if (round % 3 === 0) await mhkv.flush();
    store.setBytes('small', new Uint8Array(20_000).fill(round));
    store.setInt32('round', round);
    await mhkv.close();
    const next = await browser.load();
    const saved = next.open({ ...options, id: 'sizes' });
    expect(next.directory('/mmkv').isStoreValid('sizes')).toBe(true);
    expect(saved.getBytes('small')).toStrictEqual(new Uint8Array(20_000).fill(round));
    expect(saved.getBytes('large')).toBeUndefined();
    await next.close();
  }
});

test('a second load fails until the first is closed', async () => {
  const browser = new FakeBrowser();
  const first = await browser.load();
  const error = await browser.load().catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(StorageInUseError);
  expect(error).toMatchObject({ storage: 'mhkv', message: expect.stringContaining('another tab') });

  const elsewhere = await browser.load({ storage: 'other' });
  expect(elsewhere.createMMKV().getAllKeys()).toStrictEqual([]);
  await first.close();
  await browser.load();
});

test('close() closes every store, can be called again, and logs nothing', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const mhkv = await new FakeBrowser().load();
  const store = mhkv.createMMKV();
  store.set('key', 'value');
  mhkv.openTemporary().close();
  const reasons: unknown[] = [];
  store.subscribe((batch) => reasons.push(batch.reason));
  await Promise.all([mhkv.close(), mhkv.close()]);
  await mhkv.flush();
  expect(reasons).toStrictEqual(['closed']);
  expect(logged).not.toHaveBeenCalled();
  expect(store.isClosed).toBe(true);
  expect(store.setString('key', 'later')).toBe(false);
  expect(mhkv.createMMKV().setString('key', 'later')).toBe(false);
});

test('temporary and removed stores leave nothing behind', async () => {
  const browser = new FakeBrowser();
  const mhkv = await browser.load();
  for (const store of Array.from({ length: 20 }, () => mhkv.openTemporary())) {
    expect(store.directory).toMatch(/^\/tmp\//);
    expect(store.setString('key', 'value')).toBe(true);
  }
  await mhkv.flush();
  expect(await browser.blockCount()).toBe(0);
  const store = mhkv.open({ ...options, id: 'removed' });
  store.setString('key', 'value');
  await mhkv.flush();
  expect(await browser.blockCount()).toBeGreaterThan(0);
  store.close();
  expect(mhkv.directory('/mmkv').removeAllStores()).toBe(1);
  await mhkv.flush();
  expect(await browser.blockCount()).toBe(0);
});

test('what is written is saved by itself, at the end of a turn', async () => {
  const browser = new FakeBrowser();
  const store = (await browser.load()).createMMKV();
  store.set('key', 'saved later');
  await vi.waitFor(async () => expect(await browser.includes('saved later')).toBe(true));
});

test('what could not be saved is in memory, and saved once it can be', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const browser = new FakeBrowser();
  const mhkv = await browser.load();
  const store = mhkv.createMMKV();
  store.set('key', 'first');
  await mhkv.flush();
  browser.isFull = true;
  expect(store.setString('key', 'late')).toBe(true);
  await expect(mhkv.flush()).rejects.toMatchObject({ name: 'QuotaExceededError' });
  store.setBytes('large', new Uint8Array(100_000).fill(1));
  await vi.waitFor(() =>
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('not saved'),
      expect.objectContaining({ name: 'QuotaExceededError' }),
    ),
  );
  expect(store.getString('key')).toBe('late');
  browser.isFull = false;
  store.setInt32('after', 1);
  await mhkv.close();
  const next = (await browser.load()).createMMKV();
  expect(next.getString('key')).toBe('late');
  expect(next.getBytes('large')).toStrictEqual(new Uint8Array(100_000).fill(1));
  expect(next.getInt32('after')).toBe(1);
});

test('a save that fails half way saves nothing', async () => {
  const browser = new FakeBrowser();
  const mhkv = await browser.load();
  const store = mhkv.createMMKV();
  store.set('key', 'before');
  await mhkv.flush();
  const { put } = IDBObjectStore.prototype;
  const failing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...parameters
  ) {
    if (failing.mock.calls.length > 2) throw new DOMException('', 'DataCloneError');
    return put.apply(this, parameters);
  });
  store.set('key', 'half saved');
  await expect(mhkv.flush()).rejects.toMatchObject({ name: 'DataCloneError' });
  failing.mockRestore();
  expect(await browser.includes('half saved')).toBe(false);
  await mhkv.flush();
  expect(await browser.includes('half saved')).toBe(true);
});

test('a load that fails lets go of the files', async () => {
  const browser = new FakeBrowser();
  await expect(browser.load({ wasm: new Uint8Array([1]) })).rejects.toThrow(
    WebAssembly.CompileError,
  );
  await browser.load();
});

test('loading fails where there is no IndexedDB', async () => {
  const browser = new FakeBrowser();
  vi.stubGlobal('indexedDB', undefined);
  await expect(browser.load()).rejects.toThrow(/needs IndexedDB/);
});
