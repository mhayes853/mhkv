import { expect, test, vi } from 'vitest';
import {
  Expiry,
  Key,
  Mode,
  type IntegrityFailure,
  type LogMessage,
  type MMKVKey,
  type MMKVStatus,
  type OpenOptions,
} from '../src/index.js';
import { MHKV_SYNC_FAILED } from '../src/raw.js';
import { FakeBrowser } from './support/browser.js';

const at = (id: string, rest: Partial<OpenOptions> = {}): OpenOptions => ({
  directory: '/mmkv',
  mode: Mode.SINGLE_PROCESS,
  id,
  ...rest,
});

const failsWith = (code: MMKVStatus) => expect.objectContaining({ code });

test('reads each type back, and tells a missing key from an empty value', async () => {
  const mhkv = await new FakeBrowser().load();
  using store = mhkv.open(at('values'));
  const values: [MMKVKey<any, false>, unknown][] = [
    [Key.boolean('false'), false],
    [Key.int32('int32'), -2147483648],
    [Key.uint32('uint32'), 4294967295],
    [Key.int64('int64'), -9223372036854775808n],
    [Key.uint64('uint64'), 18446744073709551615n],
    [Key.float('float'), 1.5],
    [Key.double('double'), Math.PI],
    [Key.string('empty'), ''],
    [Key.string('string'), '\ufeffblob ✓ 日本語 👋'],
    [Key.string('long'), 'é'.repeat(100_000)],
    [Key.bytes('no bytes'), new Uint8Array()],
    [Key.bytes('bytes'), new Uint8Array(200_000).fill(0xab)],
    [Key.strings('no strings'), []],
    [Key.strings('strings'), ['a', '', 'ç', 'z'.repeat(5000)]],
    [Key.json('json'), { nested: [1, null] }],
  ];
  for (const [key, value] of values) {
    expect(store.get(key), key.name).toBeUndefined();
    expect(store.set(key, value), key.name).toBe(true);
    expect(store.get(key), key.name).toStrictEqual(value);
  }
  expect(store.count).toBe(values.length);
  expect(store.valueSize('bytes')).toBe(200_000);
  expect(store.valueSize('missing')).toBeUndefined();
});

test('keys, removal, and importing', async () => {
  const mhkv = await new FakeBrowser().load();
  using store = mhkv.openTemporary();
  for (const key of ['user', 'user.name', 'user/email', 'other']) store.setString(key, key);
  expect([...store.keys].sort()).toStrictEqual(['other', 'user', 'user.name', 'user/email']);
  expect(store.keysUnder('user').sort()).toStrictEqual(['user', 'user.name']);
  expect(store.keysUnder('user', '/').sort()).toStrictEqual(['user', 'user/email']);

  using copy = mhkv.openTemporary();
  expect(copy.importAll(store)).toBe(4);
  store.removeUnder('user');
  store.removeMany(['user/email']);
  expect(store.getAllKeys()).toStrictEqual(['other']);
  expect(store.remove('other')).toBe(true);
  expect(store.remove('other')).toBe(false);
  copy.removeAll();
  expect(copy.count).toBe(0);
});

test('the exclusive lock batches changes, and passes on what its block throws', async () => {
  const mhkv = await new FakeBrowser().load();
  using store = mhkv.openTemporary();
  const batches: string[][] = [];
  using _subscription = store.subscribe((batch) => batches.push([...batch.keys].sort()));
  const locked = store.withExclusiveLock(() => {
    store.setString('a', '1');
    store.withExclusiveLock(() => store.setString('b', '2'));
    expect(batches).toStrictEqual([]);
    return 'done';
  });
  expect(locked).toStrictEqual({ locked: true, value: 'done' });
  expect(batches).toStrictEqual([['a', 'b']]);
  expect(() =>
    store.withExclusiveLock(() => {
      throw new Error('in the block');
    }),
  ).toThrow('in the block');
  expect(store.setString('after', 'ok')).toBe(true);
  store.close();
  expect(store.withExclusiveLock(() => {})).toMatchObject({ locked: false });
});

test('expiry, rekeying, and maintenance', async () => {
  const browser = new FakeBrowser();
  const mhkv = await browser.load();
  const store = mhkv.open(at('secret', { encryption: { cipher: 'aes256', key: 'first' } }));
  store.setString('soon', 'gone', { expiry: Expiry.after(1) });
  store.setString('kept', 'here', { expiry: Expiry.never() });
  expect(store.isExpiryEnabled).toBe(true);
  await vi.waitFor(() => expect(store.getString('soon')).toBeUndefined(), 3000);
  store.disableExpiry();
  expect(store.isExpiryEnabled).toBe(false);

  store.setBytes('large', new Uint8Array(200_000));
  const size = store.byteSize;
  store.remove('large');
  store.trim();
  expect(store.byteSize).toBeLessThan(size);
  expect(store.usedByteSize).toBeLessThan(size);
  store.releaseMemory();
  expect(store.getString('kept')).toBe('here');

  store.rekey({ cipher: 'aes128', key: 'second' });
  await mhkv.close();
  const next = await browser.load();
  using reopened = next.open(at('secret', { encryption: { cipher: 'aes128', key: 'second' } }));
  expect(reopened.getString('kept')).toBe('here');
  reopened.rekey({ cipher: 'none' });
  expect(reopened.isEncrypted).toBe(false);
});

test('directories, and restoring', async () => {
  const mhkv = await new FakeBrowser().load();
  const directory = mhkv.directory('/mmkv');
  expect(directory.removeAllStores()).toBe(0);
  using store = mhkv.open(at('settings'));
  store.setString('key', 'new');
  using old = mhkv.open(at('settings', { directory: '/old' }));
  old.setString('key', 'old');
  old.close();
  expect(directory.containsStore('settings')).toBe(true);
  expect(directory.isStoreValid('settings')).toBe(true);
  expect(store.restore('/none')).toBe(false);
  expect(store.restore('/old')).toBe(true);
  expect(store.getString('key')).toBe('old');
  store.close();
  expect(directory.restoreAllStores('/old')).toBe(1);
  expect(directory.removeStore('settings')).toBe(true);
  expect(directory.removeStore('settings')).toBe(false);
  expect(directory.restoreStore('settings', '/old')).toBe(true);
});

test('the API of react-native-mmkv has a default directory', async () => {
  const mhkv = await new FakeBrowser().load();
  const storage = mhkv.createMMKV({ id: 'compatible' });
  storage.set('number', 1.5);
  storage.set('buffer', new Uint8Array([1, 2]).buffer);
  expect(storage.getNumber('number')).toBe(1.5);
  expect(new Uint8Array(storage.getBuffer('buffer')!)).toStrictEqual(new Uint8Array([1, 2]));
  expect(mhkv.existsMMKV('compatible')).toBe(true);
  storage.close();
  expect(mhkv.deleteMMKV('compatible')).toBe(true);
  expect(mhkv.existsMMKV('compatible')).toBe(false);
});

test('each status a browser can cause', async () => {
  const browser = new FakeBrowser();
  const mhkv = await browser.load();
  const directory = mhkv.directory('/mmkv');
  const store = mhkv.open(at('open'));
  store.setString('key', 'value');

  expect(() => mhkv.open(at('id', { directory: '' }))).toThrow(failsWith('open-failed'));
  // WASI has no processes to share a store with.
  expect(() => mhkv.open(at('id', { mode: Mode.MULTI_PROCESS }))).toThrow(
    failsWith('invalid-argument'),
  );
  expect(() => mhkv.open(at('id', { encryption: { cipher: 'aes128', key: '' } }))).toThrow(
    failsWith('invalid-encryption-key'),
  );
  expect(() => directory.removeStore('open')).toThrow(failsWith('store-is-open'));
  expect(() => directory.removeAllStores()).toThrow(failsWith('stores-are-open'));
  expect(() => mhkv.directory('/mmkv/open').removeAllStores()).toThrow(
    failsWith('directory-unreadable'),
  );
  // Backing up links and renames files, which the file system cannot do yet. See the README.
  expect(() => store.backUp('/backup')).toThrow(failsWith('backup-failed'));
  expect(() => directory.backUpAllStores('/backup')).toThrow(failsWith('stores-not-backed-up'));
  expect(() => store.backUp('/mmkv')).toThrow(failsWith('backup-is-store-directory'));
  store.close();
  expect(() => store.disableExpiry()).toThrow(failsWith('store-is-closed'));

  using reader = mhkv.open(at('open', { readOnly: true }));
  expect(reader.getString('key')).toBe('value');
  expect(reader.setString('key', 'rejected')).toBe(false);
  expect(() => reader.rekey({ cipher: 'aes128', key: 'key' })).toThrow(
    failsWith('rekey-failed'),
  );
});

test('a store that is corrupt, or is opened with another key, is reported', async () => {
  const browser = new FakeBrowser();
  const first = await browser.load();
  const written = first.open(at('damaged'));
  written.setString('key', 'some value');
  written.close();
  await first.close();
  await browser.corrupt(5);

  const mhkv = await browser.load();
  const messages: LogMessage[] = [];
  const failures: IntegrityFailure[] = [];
  mhkv.log.minimumLevel = 'info';
  mhkv.log.setHandler((message) => messages.push(message));
  using _subscription = mhkv.subscribeToIntegrityFailures((failure) => failures.push(failure));
  expect(mhkv.directory('/mmkv').isStoreValid('damaged')).toBe(false);
  using target = mhkv.open(at('damaged', { directory: '/other' }));
  expect(() => target.restore('/mmkv')).toThrow(failsWith('backup-invalid'));
  using reopened = mhkv.open(at('damaged', { recovery: 'discard' }));
  expect(reopened.getString('key')).toBeUndefined();
  expect(failures).toContainEqual({ id: 'damaged', kind: 'checksum' });
  expect(messages).toContainEqual({
    level: expect.stringMatching(/^(info|warning|error)$/),
    text: expect.stringContaining('damaged'),
    file: expect.any(String),
    functionName: expect.any(String),
    line: expect.any(Number),
  });
  mhkv.log.setHandler(null);
});

test('a wrong encryption key does not open a store', async () => {
  const mhkv = await new FakeBrowser().load();
  // About one store in a thousand decodes with a wrong key, so a store that opens is passed over.
  const refuses = (id: string): boolean => {
    const written = mhkv.open(at(id, { encryption: { cipher: 'aes128', key: 'right' } }));
    written.setString('key', 'value');
    written.close();
    try {
      mhkv.open(at(id, { encryption: { cipher: 'aes128', key: 'wrong' } })).close();
      return false;
    } catch (error) {
      expect(error).toEqual(failsWith('wrong-encryption-key'));
      return true;
    }
  };
  expect(['1', '2', '3'].some(refuses)).toBe(true);
});

test('stores have no sync(), and the raw layer names flush()', async () => {
  const { raw, openTemporary } = await new FakeBrowser().load();
  using store = openTemporary();
  expect('sync' in store).toBe(false);
  // @ts-expect-error Nor do they in their type.
  expect(() => store.sync()).toThrow(TypeError);

  const configuration = raw.mhkv_configuration_create_temporary();
  const opened = raw.mhkv_store_open(configuration).store!;
  expect(raw.mhkv_store_sync(opened)).toBe(MHKV_SYNC_FAILED);
  expect(raw.mhkv_status_message(MHKV_SYNC_FAILED)).toContain('flush()');
  raw.mhkv_store_destroy(opened);
  raw.mhkv_configuration_destroy(configuration);
});
