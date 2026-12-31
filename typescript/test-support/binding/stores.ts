import {
  Expiry,
  type IntegrityFailure,
  Key,
  type LogMessage,
  type MMKVKey,
  Mode,
  type OpenOptions,
} from 'mhkv-core';
import { expect, onTestFinished, test, vi } from 'vitest';
import { failsWith, type LoadBinding } from './host.js';

const at = (directory: string, id: string, rest: Partial<OpenOptions> = {}): OpenOptions => ({
  directory,
  mode: Mode.SINGLE_PROCESS,
  id,
  ...rest,
});

const VALUES: readonly [MMKVKey<any, false>, unknown][] = [
  [Key.boolean('false'), false],
  [Key.boolean('true'), true],
  [Key.int32('int32 zero'), 0],
  [Key.int32('int32'), -2147483648],
  [Key.uint32('uint32'), 4294967295],
  [Key.int64('int64'), -9223372036854775808n],
  [Key.uint64('uint64'), 18446744073709551615n],
  [Key.float('float'), 1.5],
  [Key.double('double'), Math.PI],
  [Key.string('empty'), ''],
  [Key.string('string'), '\ufeffblob ✓ 日本語 👋'],
  [Key.bytes('no bytes'), new Uint8Array()],
  [Key.bytes('bytes'), new Uint8Array([0, 1, 2, 254, 255])],
  [Key.strings('no strings'), []],
  [Key.strings('strings'), ['a', '', 'ç', '日本語']],
  [Key.json('json'), { nested: [1, null] }],
  // More than is read before the size of a value is known.
  [Key.string('long'), 'é'.repeat(100_000)],
  [Key.bytes('many bytes'), new Uint8Array(200_000).fill(0xab)],
  [Key.strings('many strings'), Array.from({ length: 200 }, (_, i) => `${i}-${'z'.repeat(30)}`)],
];

/** Tests what the stores of every binding do. */
export function testStores(load: LoadBinding): void {
  test('reads each type back, and tells a missing key from an empty value', async () => {
    const { mhkv } = await load();
    using store = mhkv.openTemporary();
    for (const [key, value] of VALUES) {
      expect(store.get(key), key.name).toBeUndefined();
      expect(store.set(key, value), key.name).toBe(true);
      expect(store.get(key), key.name).toStrictEqual(value);
    }
    expect(store.count).toBe(VALUES.length);
    expect(store.valueSize('many bytes')).toBe(200_000);
    expect(store.valueSize('missing')).toBeUndefined();
    expect(store.getBuffer('missing')).toBeUndefined();
  });

  test('update() replaces, starts from the default, and removes', async () => {
    const { mhkv } = await load();
    using store = mhkv.openTemporary();
    const counter = Key.int64('counter', { default: 0n });
    expect(store.update(counter, (count) => count + 10n)).toBe(true);
    expect(store.update(counter, (count) => count + 5n)).toBe(true);
    expect(store.get(counter)).toBe(15n);
    expect(store.update(counter, () => undefined)).toBe(true);
    expect(store.contains(counter)).toBe(false);
  });

  test('keys, removal, and importing', async () => {
    const { mhkv } = await load();
    using store = mhkv.openTemporary();
    const keys = ['other', 'user', 'user.name', 'user/email', 'username'];
    for (const key of keys) store.setString(key, key);
    expect([...store.keys].sort()).toStrictEqual(keys);
    expect([...store].sort()).toStrictEqual(keys);
    expect(store.keysUnder('user').sort()).toStrictEqual(['user', 'user.name']);
    expect(store.keysUnder('user', '/').sort()).toStrictEqual(['user', 'user/email']);

    using copy = mhkv.openTemporary();
    expect(copy.importAll(store)).toBe(5);
    expect(copy.getString('user.name')).toBe('user.name');
    store.removeUnder('user');
    store.removeMany(['user/email', 'username']);
    expect(store.getAllKeys()).toStrictEqual(['other']);
    expect(store.remove('other')).toBe(true);
    expect(store.remove('other')).toBe(false);
    copy.removeAll();
    expect(copy.count).toBe(0);
  });

  test('the exclusive lock batches changes, and passes on what its block throws', async () => {
    const { mhkv } = await load();
    using store = mhkv.openTemporary();
    const batches: string[][] = [];
    using _subscription = store.subscribe((batch) => batches.push([...batch.keys].sort()));
    const locked = store.withExclusiveLock(() => {
      store.setString('a', '1');
      const inner = store.withExclusiveLock(() => store.setString('b', '2'));
      expect(inner).toStrictEqual({ locked: true, value: true });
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

  test('a write that fails returns false', async () => {
    const { mhkv, newDirectory } = await load();
    const directory = newDirectory();
    const store = mhkv.open(at(directory, 'limits', { itemSizeLimit: 32 }));
    expect(store.setString('', 'no key')).toBe(false);
    expect(store.setString('large', 'x'.repeat(256))).toBe(false);
    expect(store.setString('key', 'value', { expiry: Expiry.after(NaN) })).toBe(false);
    expect(store.setString('key', 'value')).toBe(true);
    store.close();
    store.close();
    expect(store.isClosed).toBe(true);
    expect(store.getString('key')).toBeUndefined();
    expect(store.setString('key', 'closed')).toBe(false);
    expect(() => store.disableExpiry()).toThrow(failsWith('store-is-closed'));
  });

  test('every handle of a store has to be read-only, or none', async () => {
    const { mhkv, newDirectory } = await load();
    const directory = newDirectory();
    const options = at(directory, 'store');
    using writer = mhkv.open(options);
    expect(writer.setString('key', 'value')).toBe(true);
    expect(() => mhkv.open({ ...options, readOnly: true })).toThrow(failsWith('open-failed'));
    expect(writer.isReadOnly).toBe(false);
    expect(writer.setString('key', 'updated')).toBe(true);
    writer.close();

    using reader = mhkv.open({ ...options, readOnly: true });
    expect(() => mhkv.open(options)).toThrow(failsWith('open-failed'));
    using second = mhkv.createMMKV({ path: directory, id: 'store', readOnly: true });
    expect(second.isReadOnly).toBe(true);
    expect(second.setString('key', 'rejected')).toBe(false);
    expect(reader.getString('key')).toBe('updated');
    expect(() => reader.rekey({ cipher: 'aes128', key: 'key' })).toThrow(
      failsWith('rekey-failed'),
    );
  });

  test('expiry, rekeying, and maintenance', async () => {
    const { mhkv, newDirectory } = await load();
    const options = at(newDirectory(), 'secret', { compareBeforeSet: true });
    const store = mhkv.open({ ...options, encryption: { cipher: 'aes256', key: 'first' } });
    expect(store.isEncrypted).toBe(true);
    expect(store.isExpiryEnabled).toBe(false);
    expect(store.setString('soon', 'gone', { expiry: Expiry.after(1) })).toBe(true);
    expect(store.setString('kept', 'here', { expiry: Expiry.never() })).toBe(true);
    expect(store.isExpiryEnabled).toBe(true);
    expect(store.getString('soon')).toBe('gone');
    await vi.waitFor(() => expect(store.getString('soon')).toBeUndefined(), 3000);
    store.disableExpiry();
    expect(store.isExpiryEnabled).toBe(false);

    store.setBytes('large', new Uint8Array(200_000));
    const size = store.byteSize;
    expect(store.size).toBe(size);
    store.remove('large');
    store.trim();
    expect(store.byteSize).toBeLessThan(size);
    expect(store.usedByteSize).toBeGreaterThan(0);
    expect(store.usedByteSize).toBeLessThan(size);
    store.releaseMemory();
    expect(store.getString('kept')).toBe('here');

    store.rekey({ cipher: 'aes128', key: 'second' });
    expect(store.isEncrypted).toBe(true);
    store.close();
    using reopened = mhkv.open({ ...options, encryption: { cipher: 'aes128', key: 'second' } });
    expect(reopened.getString('kept')).toBe('here');
    reopened.rekey({ cipher: 'none' });
    expect(reopened.isEncrypted).toBe(false);
    expect(reopened.getString('kept')).toBe('here');
  });

  test('directories, and restoring', async () => {
    const { mhkv, newDirectory } = await load();
    const directory = mhkv.directory(newDirectory());
    const old = newDirectory();
    expect(directory.containsStore('store')).toBe(false);
    expect(directory.removeAllStores()).toBe(0);
    using store = mhkv.open(at(directory.path, 'store'));
    store.setString('key', 'new');
    using backup = mhkv.open(at(old, 'store'));
    backup.setString('key', 'old');
    backup.close();
    expect(directory.containsStore('store')).toBe(true);
    expect(directory.isStoreValid('store')).toBe(true);
    expect(() => directory.removeStore('store')).toThrow(failsWith('store-is-open'));
    expect(() => directory.removeAllStores()).toThrow(failsWith('stores-are-open'));
    expect(() => store.backUp(directory)).toThrow(failsWith('backup-is-store-directory'));

    expect(store.restore(newDirectory())).toBe(false);
    expect(store.restore(old)).toBe(true);
    expect(store.getString('key')).toBe('old');
    store.close();
    expect(directory.restoreAllStores(old)).toBe(1);
    expect(directory.removeStore('store')).toBe(true);
    expect(directory.removeStore('store')).toBe(false);
    expect(directory.restoreStore('store', old)).toBe(true);
    expect(directory.removeAllStores()).toBe(1);
  });

  test('a store and a directory are backed up, and restored', async () => {
    const { mhkv, newDirectory } = await load();
    const stores = mhkv.directory(newDirectory());
    const backup = mhkv.directory(newDirectory());
    const encryption = { cipher: 'aes256', key: 'secret' } as const;
    const store = mhkv.open(at(stores.path, 'store', { encryption }));
    // The backup is made, then replaced with a larger one, and with one that is smaller again.
    for (const size of [1, 500_000, 2]) {
      store.setBytes('key', new Uint8Array(size));
      store.trim();
      store.backUp(backup);
      expect(backup.isStoreValid('store')).toBe(true);
      store.setBytes('key', new Uint8Array());
      expect(store.restore(backup)).toBe(true);
      expect(store.getBytes('key')).toHaveLength(size);
    }
    using opened = mhkv.open(at(backup.path, 'store', { encryption }));
    expect(opened.getBytes('key')).toStrictEqual(new Uint8Array(2));
    expect(() => store.backUp(backup)).toThrow(failsWith('store-is-open'));
    expect(() => stores.backUpAllStores(backup)).toThrow(failsWith('stores-are-open'));
    opened.close();
    store.close();

    expect(stores.backUpStore('another', backup)).toBe(false);
    expect(stores.backUpStore('store', backup)).toBe(true);
    expect(stores.removeStore('store')).toBe(true);
    expect(stores.restoreStore('store', backup)).toBe(true);
    expect(stores.containsStore('store')).toBe(true);
    expect(stores.backUpAllStores(backup)).toBe(1);
    expect(stores.removeAllStores()).toBe(1);
    expect(stores.restoreAllStores(backup)).toBe(1);
    expect(stores.isStoreValid('store')).toBe(true);
  });

  test('a configuration that is not valid fails the open', async () => {
    const { mhkv, newDirectory } = await load();
    const directory = newDirectory();
    const open = (rest: Partial<OpenOptions>) => () => mhkv.open(at(directory, 'store', rest));
    expect(open({ directory: '' })).toThrow(failsWith('open-failed'));
    expect(open({ mode: 'invalid' as Mode })).toThrow(failsWith('invalid-argument'));
    expect(open({ encryption: { cipher: 'aes128', key: '' } })).toThrow(
      failsWith('invalid-encryption-key'),
    );
  });

  test('a store does not open with another key than its own', async () => {
    const { mhkv, newDirectory } = await load();
    const directory = newDirectory();
    const failures: IntegrityFailure[] = [];
    using _subscription = mhkv.subscribeToIntegrityFailures((failure) => failures.push(failure));
    // A key is found to be wrong when the data does not decode with it, and about one store in a
    // thousand happens to, so a store that opens is passed over for a new one.
    const refuses = (id: string): boolean => {
      const right = at(directory, id, { encryption: { cipher: 'aes128', key: 'right' } });
      const store = mhkv.open(right);
      store.setString('key', 'value');
      store.close();
      try {
        mhkv.open({ ...right, encryption: { cipher: 'aes128', key: 'wrong' } }).close();
        return false;
      } catch (error) {
        expect(error).toEqual(failsWith('wrong-encryption-key'));
      }
      expect(failures).toStrictEqual([{ id, kind: 'wrong-encryption-key' }]);
      using reopened = mhkv.open(right);
      expect(reopened.getString('key')).toBe('value');
      return true;
    };
    expect(['1', '2', '3', '4', '5'].some(refuses), 'a store refuses the wrong key').toBe(true);
  });

  test('a store that is corrupt is reported, and not restored from', async () => {
    const { mhkv: first, newDirectory, corrupt } = await load();
    const directory = newDirectory();
    const written = first.open(at(directory, 'damaged'));
    written.setString('key', 'some value');
    written.close();
    const mhkv = await corrupt(directory, 'damaged');

    const { log } = mhkv;
    const level = log.minimumLevel;
    onTestFinished(() => {
      log.setHandler(null);
      log.minimumLevel = level;
    });
    const messages: LogMessage[] = [];
    const failures: IntegrityFailure[] = [];
    log.minimumLevel = 'info';
    expect(log.minimumLevel).toBe('info');
    log.setHandler((message) => messages.push(message));
    using _subscription = mhkv.subscribeToIntegrityFailures((failure) => failures.push(failure));

    expect(mhkv.directory(directory).isStoreValid('damaged')).toBe(false);
    using target = mhkv.open(at(newDirectory(), 'damaged'));
    expect(() => target.restore(directory)).toThrow(failsWith('backup-invalid'));
    expect(() => mhkv.directory(newDirectory()).restoreStore('damaged', directory)).toThrow(
      failsWith('backup-invalid'),
    );
    using reopened = mhkv.open(at(directory, 'damaged', { recovery: 'discard' }));
    expect(reopened.getString('key')).toBeUndefined();
    expect(failures).toContainEqual({ id: 'damaged', kind: 'checksum' });
    expect(messages).toContainEqual({
      level: expect.stringMatching(/^(info|warning|error)$/),
      text: expect.stringContaining('damaged'),
      file: expect.any(String),
      functionName: expect.any(String),
      line: expect.any(Number),
    });
  });

  test('the API of react-native-mmkv', async () => {
    const { mhkv, newDirectory } = await load();
    const path = newDirectory();
    const storage = mhkv.createMMKV({ id: 'compatible', path, encryptionKey: 'key' });
    expect(storage.id).toBe('compatible');
    expect(storage.isEncrypted).toBe(true);
    expect(mhkv.existsMMKV('compatible', path)).toBe(true);

    const changed: string[] = [];
    const listener = storage.addOnValueChangedListener((key) => changed.push(key));
    storage.set('string', 'text');
    storage.set('number', 42.5);
    storage.set('boolean', true);
    storage.set('buffer', new Uint8Array([9, 8, 7]).buffer);
    expect(storage.getString('string')).toBe('text');
    expect(storage.getNumber('number')).toBe(42.5);
    expect(storage.getBoolean('boolean')).toBe(true);
    expect(new Uint8Array(storage.getBuffer('buffer')!)).toStrictEqual(new Uint8Array([9, 8, 7]));
    expect(storage.getAllKeys().sort()).toStrictEqual(['boolean', 'buffer', 'number', 'string']);
    expect(changed).toStrictEqual(['string', 'number', 'boolean', 'buffer']);

    storage.recrypt('other key');
    expect(storage.getString('string')).toBe('text');
    storage.recrypt(undefined);
    expect(storage.isEncrypted).toBe(false);
    expect(storage.getString('string')).toBe('text');

    listener.remove();
    storage.clearAll();
    expect(storage.getAllKeys()).toStrictEqual([]);
    storage.close();
    expect(mhkv.deleteMMKV('compatible', path)).toBe(true);
    expect(mhkv.existsMMKV('compatible', path)).toBe(false);
  });
}
