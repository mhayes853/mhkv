import { expect, test } from 'vitest';
import { failsWith } from '../../../test-support/binding/index.js';
import { Mode } from '../src/index.js';
import { MHKV_SYNC_FAILED } from '../src/raw.js';
import { FakeBrowser } from './support/browser.js';

test('what a browser does not have fails with an error', async () => {
  const mhkv = await new FakeBrowser().load();
  const directory = mhkv.directory('/mmkv');
  using store = mhkv.createMMKV({ id: 'open' });
  store.setString('key', 'value');
  // WASI has no processes to share a store with.
  expect(() => mhkv.createMMKV({ mode: Mode.MULTI_PROCESS })).toThrow(
    failsWith('invalid-argument'),
  );
  // Backing up links and renames files, which the file system cannot do yet. See the README.
  expect(() => store.backUp('/backup')).toThrow(failsWith('backup-failed'));
  expect(() => directory.backUpAllStores('/backup')).toThrow(failsWith('stores-not-backed-up'));
  expect(() => mhkv.directory('/mmkv/open').removeAllStores()).toThrow(
    failsWith('directory-unreadable'),
  );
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
