import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { loadNodeBackend, raw } from '../src/index.js';
import { MHKV_CHANGE_LOCAL_KEYS, MHKV_WHOLE_STORE_REASON_NONE } from '../src/raw.js';

test('the addon reads a change batch, and rejects what is not one', () => {
  const batch = {
    kind: MHKV_CHANGE_LOCAL_KEYS,
    wholeStoreReason: MHKV_WHOLE_STORE_REASON_NONE,
    isExternal: false,
    keys: ['', 'user.name'],
  };
  expect(raw.mhkv_change_batch_has_change_candidate(batch, '')).toBe(true);
  expect(raw.mhkv_change_batch_has_change_candidate(batch, 'user')).toBe(false);
  expect(() => raw.mhkv_change_batch_has_change_candidate({} as typeof batch, 'user')).toThrow(
    TypeError,
  );
});

test('mhkv_store_with_exclusive_lock rethrows what its body throws', () => {
  const configuration = raw.mhkv_configuration_create_temporary();
  const store = raw.mhkv_store_open(configuration).store!;
  raw.mhkv_configuration_destroy(configuration);
  expect(() =>
    raw.mhkv_store_with_exclusive_lock(store, () => {
      throw new Error('raw-lock-boom');
    }),
  ).toThrow('raw-lock-boom');
  raw.mhkv_store_destroy(store);
});

const cc = process.env.CC || 'cc';

function hasCompiler(): boolean {
  try {
    execFileSync(cc, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

test.skipIf(!hasCompiler())('a library with another ABI version does not load', () => {
  const directory = temporaryDirectory();
  const source = path.join(directory, 'abi.c');
  const libraryPath = path.join(directory, 'abi.lib');
  fs.writeFileSync(source, 'unsigned mhkv_abi_version(void) { return 999999; }\n');
  execFileSync(cc, ['-shared', '-fPIC', source, '-o', libraryPath], { stdio: 'inherit' });
  expect(() => loadNodeBackend({ libraryPath })).toThrow(/ABI version mismatch/);
});
