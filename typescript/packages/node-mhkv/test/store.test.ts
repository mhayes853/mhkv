import fs from 'node:fs';
import path from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import {
  createMMKV,
  deleteMMKV,
  directory,
  existsMMKV,
  Expiry,
  Key,
  log,
  Mode,
  open,
  openTemporary,
  subscribeToIntegrityFailures,
  type IntegrityFailure,
  type LogMessage,
} from '../src/index.js';

/** Changes a byte of the values. MMKV checksums what is used of a file, not the space after it. */
function corrupt(file: string): void {
  const data = fs.readFileSync(file);
  data[5]! ^= 0xff;
  fs.writeFileSync(file, data);
}

test('primitive types, missing vs zero/empty, and large buffer retry', () => {
  using store = openTemporary();

  // Missing keys return undefined.
  expect(store.getBoolean('missing')).toBeUndefined();
  expect(store.getInt32('missing')).toBeUndefined();
  expect(store.getUint32('missing')).toBeUndefined();
  expect(store.getInt64('missing')).toBeUndefined();
  expect(store.getUint64('missing')).toBeUndefined();
  expect(store.getFloat('missing')).toBeUndefined();
  expect(store.getDouble('missing')).toBeUndefined();
  expect(store.getString('missing')).toBeUndefined();
  expect(store.getBytes('missing')).toBeUndefined();
  expect(store.getBuffer('missing')).toBeUndefined();
  expect(store.getStrings('missing')).toBeUndefined();
  expect(store.valueSize('missing')).toBeUndefined();

  // Zero/empty/false values are distinct from missing.
  expect(store.setBoolean('false', false)).toBe(true);
  expect(store.setBoolean('true', true)).toBe(true);
  expect(store.setInt32('i32_zero', 0)).toBe(true);
  expect(store.setInt32('i32_min', -2147483648)).toBe(true);
  expect(store.setUint32('u32_max', 4294967295)).toBe(true);
  expect(store.setInt64('i64_min', -9223372036854775808n)).toBe(true);
  expect(store.setUint64('u64_max', 18446744073709551615n)).toBe(true);
  expect(store.setFloat('f32', 1.5)).toBe(true);
  expect(store.setDouble('f64', Math.PI)).toBe(true);
  expect(store.setString('empty', '')).toBe(true);
  expect(store.setString('utf8', 'blob ✓ 日本語 👋')).toBe(true);
  expect(store.setBytes('empty_bytes', new Uint8Array(0))).toBe(true);
  expect(store.setBytes('bytes', new Uint8Array([0, 1, 2, 254, 255]))).toBe(true);
  expect(store.setStrings('empty_list', [])).toBe(true);
  expect(store.setStrings('strings', ['a', '', 'ç', '日本語'])).toBe(true);

  expect(store.getBoolean('false')).toBe(false);
  expect(store.getBoolean('true')).toBe(true);
  expect(store.getInt32('i32_zero')).toBe(0);
  expect(store.getInt32('i32_min')).toBe(-2147483648);
  expect(store.getUint32('u32_max')).toBe(4294967295);
  expect(store.getInt64('i64_min')).toBe(-9223372036854775808n);
  expect(store.getUint64('u64_max')).toBe(18446744073709551615n);
  expect(store.getFloat('f32')).toBe(1.5);
  expect(store.getDouble('f64')).toBe(Math.PI);
  expect(store.getNumber('f64')).toBe(Math.PI);
  expect(store.getString('empty')).toBe('');
  expect(store.getString('utf8')).toBe('blob ✓ 日本語 👋');
  expect(store.getBytes('empty_bytes')).toStrictEqual(new Uint8Array(0));
  expect(store.getBytes('bytes')).toStrictEqual(new Uint8Array([0, 1, 2, 254, 255]));
  expect(new Uint8Array(store.getBuffer('bytes')!)).toStrictEqual(new Uint8Array([0, 1, 2, 254, 255]));
  expect(store.valueSize('bytes')).toBe(5);
  expect(store.getStrings('empty_list')).toStrictEqual([]);
  expect(store.getStrings('strings')).toStrictEqual(['a', '', 'ç', '日本語']);

  // Large string/bytes/list exercise the variable-size buffer retry loop (> stack buffer).
  const bigStr = 'x'.repeat(128 * 1024);
  const bigBytes = new Uint8Array(128 * 1024);
  bigBytes.fill(0xab);
  const bigList = Array.from({ length: 200 }, (_, i) => `item-${i}-${'z'.repeat(30)}`);

  expect(store.setString('big_str', bigStr)).toBe(true);
  expect(store.setBytes('big_bytes', bigBytes)).toBe(true);
  expect(store.setStrings('big_list', bigList)).toBe(true);

  expect(store.getString('big_str')).toBe(bigStr);
  expect(store.getBytes('big_bytes')).toStrictEqual(bigBytes);
  expect(store.getStrings('big_list')).toStrictEqual(bigList);
});

test('update() replaces, starts from the default, and removes', () => {
  using store = openTemporary();
  const counter = Key.int64('counter', { default: 0n });
  expect(store.update(counter, (c) => c + 10n)).toBe(true);
  expect(store.update(counter, (c) => c + 5n)).toBe(true);
  expect(store.get(counter)).toBe(15n);

  expect(store.update(counter, () => undefined)).toBe(true);
  expect(store.contains(counter)).toBe(false);
});

test('keys, prefix operations, removal, importAll, and iteration', () => {
  using store = openTemporary();
  store.setString('settings', 'root');
  store.setString('settings.theme', 'dark');
  store.setDouble('settings.fontSize', 16);
  store.setString('settingsOther', 'keep');
  store.setString('user/name', 'bob');
  store.setString('user/email', 'bob@example.com');

  expect(store.count).toBe(6);
  expect(store.keys.size).toBe(6);
  expect([...store].length).toBe(6);
  expect(store.keysUnder('settings').sort()).toStrictEqual(['settings', 'settings.fontSize', 'settings.theme']);
  expect(store.keysUnder('user', '/').sort()).toStrictEqual(['user/email', 'user/name']);

  store.removeUnder('settings');
  expect(store.contains('settings.theme')).toBe(false);
  expect(store.contains('settingsOther')).toBe(true);

  store.removeMany(['user/name', 'user/email']);
  expect(store.count).toBe(1);

  using dst = openTemporary();
  expect(dst.importAll(store)).toBe(1);
  expect(dst.getString('settingsOther')).toBe('keep');

  expect(store.remove('nonexistent')).toBe(false);
  expect(store.remove('settingsOther')).toBe(true);
  expect(store.count).toBe(0);
});

test('all handles must agree on readOnly until close', () => {
  const directory = temporaryDirectory();
  const options = { directory, mode: Mode.SINGLE_PROCESS };
  using writer = open(options);
  expect(writer.setString('key', 'original')).toBe(true);
  expect(() => open({ ...options, readOnly: true })).toThrow(expect.objectContaining({ code: 'open-failed' }));
  expect(writer.isReadOnly).toBe(false);
  expect(writer.setString('key', 'updated')).toBe(true);
  writer.close();

  using reader = open({ ...options, readOnly: true });
  expect(() => createMMKV({ path: directory })).toThrow(expect.objectContaining({ code: 'open-failed' }));
  using second = createMMKV({ path: directory, readOnly: true });
  expect(second.isReadOnly).toBe(true);
  expect(second.setString('key', 'rejected')).toBe(false);
  expect(reader.getString('key')).toBe('updated');
});

test('writes report failure as false without throwing', () => {
  const dir = temporaryDirectory();
  const writable = open({ directory: dir, mode: Mode.SINGLE_PROCESS, id: 'limits', itemSizeLimit: 32 });
  expect(writable.setString('', 'empty-key-rejected')).toBe(false);
  expect(writable.setString('big', 'x'.repeat(256))).toBe(false);
  expect(writable.setString('nan-exp', 'v', { expiry: Expiry.after(Number.NaN) })).toBe(false);
  expect(writable.setString('ok', 'hi')).toBe(true);
  writable.close();

  // Closed store: reads return undefined, writes return false, status ops throw store-is-closed.
  expect(writable.isClosed).toBe(true);
  expect(writable.getString('ok')).toBeUndefined();
  expect(writable.setString('ok', 'nope')).toBe(false);
  expect(() => writable.disableExpiry()).toThrow(expect.objectContaining({ code: 'store-is-closed' }));
  writable.close(); // idempotent

  // Read-only store rejects writes without throwing.
  using ro = open({ directory: dir, mode: Mode.SINGLE_PROCESS, id: 'limits', readOnly: true });
  expect(ro.isReadOnly).toBe(true);
  expect(ro.getString('ok')).toBe('hi');
  expect(ro.setString('ok', 'modified')).toBe(false);
  expect(() => ro.rekey({ cipher: 'aes128', key: 'secret' })).toThrow(expect.objectContaining({ code: 'rekey-failed' }));
});

test('expiry, disableExpiry, maintenance, encryption, and rekey', async () => {
  const dir = temporaryDirectory();
  using store = open({
    directory: dir,
    mode: Mode.SINGLE_PROCESS,
    id: 'exp',
    encryption: { cipher: 'aes256', key: 'secret-key-1' },
    compareBeforeSet: true,
  });
  expect(store.isEncrypted).toBe(true);
  expect(store.isExpiryEnabled).toBe(false);

  expect(store.setString('temp', 'soon', { expiry: Expiry.after(1) })).toBe(true);
  expect(store.setString('perm', 'stay', { expiry: Expiry.never() })).toBe(true);
  expect(store.isExpiryEnabled).toBe(true);
  expect(store.getString('temp')).toBe('soon');

  await new Promise((r) => setTimeout(r, 1200));
  expect(store.getString('temp')).toBeUndefined();
  expect(store.getString('perm')).toBe('stay');

  store.disableExpiry();
  expect(store.isExpiryEnabled).toBe(false);
  expect(store.getString('perm')).toBe('stay');

  // Maintenance
  expect(store.byteSize).toBeGreaterThan(0);
  expect(store.usedByteSize).toBeGreaterThan(0);
  expect(store.size).toBe(store.byteSize);
  store.trim();
  store.sync();
  store.releaseMemory();
  expect(store.getString('perm')).toBe('stay');

  // Rekey to AES-128 then none
  store.rekey({ cipher: 'aes128', key: 'new-key' });
  expect(store.isEncrypted).toBe(true);
  expect(store.getString('perm')).toBe('stay');
  store.rekey({ cipher: 'none' });
  expect(store.isEncrypted).toBe(false);
  expect(store.getString('perm')).toBe('stay');
});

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
    { externalChanges: { pollingEveryMs: 0, transport: { send() {}, receive: () => () => {} } } },
    { externalChanges: 'sometimes' as never },
    { compaction: { opportunisticAfterMs: 0 } },
    { compaction: { opportunisticAfterMs: NaN } },
    { compaction: 'sometimes' as never },
  ];
  for (const options of invalid) {
    expect(() => openTemporary({ mode: Mode.MULTI_PROCESS, ...options }), JSON.stringify(options)).toThrow(expect.objectContaining({ code: 'invalid-argument' }));
  }
  using store = openTemporary({ compaction: 'opportunistic', externalChanges: 'default' });
  expect(store.setString('name', 'blob')).toBe(true);
});

test('directories, backups, restore, and status errors', () => {
  const dirPath = temporaryDirectory();
  const backupPath = temporaryDirectory();
  const dir = directory(dirPath);
  const backup = directory(backupPath);

  expect(dir.containsStore('s1')).toBe(false);

  const s1 = open({ directory: dirPath, mode: Mode.SINGLE_PROCESS, id: 's1' });
  s1.setString('k', 'v1');
  expect(dir.containsStore('s1')).toBe(true);
  expect(dir.isStoreValid('s1')).toBe(true);

  // Cannot remove open store.
  expect(() => dir.removeStore('s1')).toThrow(expect.objectContaining({ code: 'store-is-open' }));
  expect(() => dir.removeAllStores()).toThrow(expect.objectContaining({ code: 'stores-are-open' }));

  // Backup to same directory fails.
  expect(() => s1.backUp(dir)).toThrow(expect.objectContaining({ code: 'backup-is-store-directory' }));

  // Backup and restore on open store.
  s1.backUp(backup);
  expect(backup.containsStore('s1')).toBe(true);
  s1.setString('k', 'v2');
  expect(s1.restore(backup)).toBe(true);
  expect(s1.getString('k')).toBe('v1');

  // Close and use directory-level operations.
  s1.close();
  expect(dir.backUpStore('s1', backup)).toBe(true);
  expect(dir.removeStore('s1')).toBe(true);
  expect(dir.containsStore('s1')).toBe(false);
  expect(dir.restoreStore('s1', backup)).toBe(true);
  expect(dir.containsStore('s1')).toBe(true);

  expect(dir.backUpAllStores(backup)).toBe(1);
  expect(dir.removeAllStores()).toBe(1);
  expect(dir.restoreAllStores(backup)).toBe(1);

  corrupt(path.join(backupPath, 's1'));
  expect(backup.isStoreValid('s1')).toBe(false);
  expect(() => dir.restoreStore('s1', backup)).toThrow(expect.objectContaining({ code: 'backup-invalid' }));

  // Invalid encryption key & empty id/directory errors.
  expect(() => open({ directory: '', mode: Mode.SINGLE_PROCESS })).toThrow(expect.objectContaining({ code: 'open-failed' }));
  expect(() =>
    open({
      directory: dirPath,
      mode: Mode.SINGLE_PROCESS,
      id: 'badkey',
      encryption: { cipher: 'aes128', key: '' },
    }),
  ).toThrow(expect.objectContaining({ code: 'invalid-encryption-key' }));
  const closed = open({ directory: dirPath, mode: Mode.SINGLE_PROCESS, id: 'closed' });
  closed.close();
  expect(() => closed.sync()).toThrow(expect.objectContaining({ code: 'store-is-closed' }));
  expect(() => open({ directory: dirPath, mode: 'invalid' as Mode })).toThrow(expect.objectContaining({ code: 'invalid-argument' }));

  // Suspended store status error.
  using mp = open({ directory: dirPath, mode: Mode.MULTI_PROCESS, id: 'mp' });
  mp.suspend();
  expect(mp.isSuspended).toBe(true);
  expect(() => mp.backUp(backup)).toThrow(expect.objectContaining({ code: 'store-is-suspended' }));
  mp.resume();
  expect(mp.isSuspended).toBe(false);
});

test('a store does not open with another key than its own', () => {
  const dir = temporaryDirectory();
  const failures: string[] = [];
  using _sub = subscribeToIntegrityFailures((f) => failures.push(`${f.id}:${f.kind}`));
  // A key is found to be wrong when the data does not decode with it, and about one store in a
  // thousand happens to, so a store that opens is passed over for a new one.
  const refuses = (id: string): boolean => {
    const config = {
      directory: dir,
      mode: Mode.SINGLE_PROCESS,
      id,
      encryption: { cipher: 'aes128', key: 'right-key' },
    } as const;
    const store = open(config);
    store.setString('k', 'v');
    store.close();

    try {
      open({ ...config, encryption: { cipher: 'aes128', key: 'wrong-key' } }).close();
      return false;
    } catch (e) {
      expect(e).toMatchObject({ code: 'wrong-encryption-key' });
    }
    expect(failures).toStrictEqual([`${id}:wrong-encryption-key`]);
    using reopened = open(config);
    expect(reopened.getString('k')).toBe('v');
    return true;
  };
  expect(['1', '2', '3', '4', '5'].some(refuses), 'a store refuses the wrong key').toBe(true);
});

test('exclusive lock batches notifications, and propagates errors', () => {
  using store = openTemporary();
  const batches: string[][] = [];
  using _sub = store.subscribe((b) => batches.push([...b.keys].sort()));

  const res = store.withExclusiveLock((s) => {
    s.setString('a', '1');
    s.setString('b', '2');
    // Recursive lock re-entry
    const inner = s.withExclusiveLock((s2) => {
      s2.setString('c', '3');
      return 42;
    });
    expect(inner).toStrictEqual({ locked: true, value: 42 });
    expect(batches.length).toBe(0); // deferred until outermost lock exits
    return 'done';
  });

  expect(res).toStrictEqual({ locked: true, value: 'done' });
  expect(batches).toStrictEqual([['a', 'b', 'c']]);

  // Error inside locked block propagates cleanly and releases lock.
  expect(() =>
    store.withExclusiveLock(() => {
      throw new Error('boom inside lock');
    }),
  ).toThrow(/boom inside lock/);
  // Store remains usable afterwards.
  expect(store.setString('after', 'ok')).toBe(true);
});

test('react-native-mmkv v4 drop-in compatibility surface', () => {
  const dir = temporaryDirectory();
  const mmkv = createMMKV({ id: 'compat', path: dir, encryptionKey: 'my-key' });
  expect(mmkv.id).toBe('compat');
  expect(mmkv.isEncrypted).toBe(true);
  expect(existsMMKV('compat', dir)).toBe(true);

  const changed: string[] = [];
  const listener = mmkv.addOnValueChangedListener((k) => changed.push(k));

  mmkv.set('str', 'hello');
  mmkv.set('num', 42.5);
  mmkv.set('bool', true);
  mmkv.set('buf', new Uint8Array([9, 8, 7]).buffer);

  expect(mmkv.getString('str')).toBe('hello');
  expect(mmkv.getNumber('num')).toBe(42.5);
  expect(mmkv.getBoolean('bool')).toBe(true);
  expect(Array.from(new Uint8Array(mmkv.getBuffer('buf')!))).toStrictEqual([9, 8, 7]);
  expect(mmkv.getAllKeys().sort()).toStrictEqual(['bool', 'buf', 'num', 'str']);
  expect(changed).toStrictEqual(['str', 'num', 'bool', 'buf']);

  mmkv.recrypt('other-key');
  expect(mmkv.getString('str')).toBe('hello');
  mmkv.recrypt(undefined);
  expect(mmkv.isEncrypted).toBe(false);
  expect(mmkv.getString('str')).toBe('hello');

  listener.remove();
  mmkv.clearAll();
  expect(mmkv.getAllKeys()).toStrictEqual([]);

  mmkv.close();
  expect(deleteMMKV('compat', dir)).toBe(true);
  expect(existsMMKV('compat', dir)).toBe(false);
});

test('the log handler and integrity failure listeners hear of a corrupt store', () => {
  const dir = temporaryDirectory();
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
  using _sub = subscribeToIntegrityFailures((failure) => failures.push(failure));

  const options = { directory: dir, mode: Mode.SINGLE_PROCESS, id: 'corrupt-me' };
  const written = open(options);
  written.setString('k', 'hello world');
  written.close();
  corrupt(path.join(dir, 'corrupt-me'));

  using reopened = open({ ...options, recovery: 'discard' });
  expect(reopened.getString('k')).toBeUndefined();
  expect(messages).toContainEqual({
    level: expect.stringMatching(/^(info|warning|error)$/),
    text: expect.stringContaining('corrupt-me'),
    file: expect.any(String),
    functionName: expect.any(String),
    line: expect.any(Number),
  });
  expect(failures).toContainEqual({ id: 'corrupt-me', kind: 'checksum' });
});
