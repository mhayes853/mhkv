import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  loadNodeBackend,
  raw,
  MHKV_ABI_VERSION,
  MHKV_RAW_FUNCTIONS,
} from '../src/index.js';
import * as rawModule from '../src/raw.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function findHeaderPath(): string {
  let dir = here;
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, 'swift', 'Sources', 'CMHKV', 'include', 'mhkv.h');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    dir = path.dirname(dir);
  }
  // Fallback to packaged header in lib/mhkv.h (when running outside repo checkout).
  let pkg = here;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(pkg, 'lib', 'mhkv.h');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    pkg = path.dirname(pkg);
  }
  throw new Error('Could not locate mhkv.h');
}

test('node raw layer wraps every function declared in mhkv.h', () => {
  const source = fs.readFileSync(findHeaderPath(), 'utf8').replace(/\/\/[^\n]*/g, '');
  const declared = new Set<string>();
  for (const match of source.matchAll(/\b(mhkv_[a-z0-9_]+)\s*\(/g)) {
    const name = match[1];
    if (!name) continue;
    const before = source.slice(Math.max(0, (match.index ?? 0) - 4), match.index ?? 0);
    if (before.includes('(*')) continue;
    declared.add(name);
  }

  assert.equal(raw.mhkv_abi_version(), MHKV_ABI_VERSION);
  for (const name of declared) {
    assert.equal(
      typeof (raw as unknown as Record<string, unknown>)[name],
      'function',
      `node-mhkv raw layer is missing ${name}`,
    );
  }
  for (const name of MHKV_RAW_FUNCTIONS) {
    assert.ok(declared.has(name), `Extra function in MHKV_RAW_FUNCTIONS: ${name}`);
  }
});

test('raw change batches answer candidate checks', () => {
  const names = {
    kind: rawModule.MHKV_CHANGE_EXTERNAL_KEYS,
    wholeStoreReason: rawModule.MHKV_WHOLE_STORE_REASON_NONE,
    isExternal: true,
    keys: ['', 'user.name', 'a/b'],
  };
  assert.equal(raw.mhkv_change_batch_has_change_candidate(names, 'user.name'), true);
  assert.equal(raw.mhkv_change_batch_has_change_candidate(names, ''), true);
  assert.equal(raw.mhkv_change_batch_has_change_candidate(names, 'user'), false);
  assert.equal(raw.mhkv_change_batch_has_change_candidates_under(names, 'user', null), true);
  assert.equal(raw.mhkv_change_batch_has_change_candidates_under(names, 'a', null), false);
  assert.equal(raw.mhkv_change_batch_has_change_candidates_under(names, 'a', '/'), true);

  const wholeStore = {
    kind: rawModule.MHKV_CHANGE_WHOLE_STORE,
    wholeStoreReason: rawModule.MHKV_WHOLE_STORE_REASON_CLOSED,
    isExternal: false,
    keys: [],
  };
  assert.equal(raw.mhkv_change_batch_has_change_candidate(wholeStore, 'any'), true);
  assert.equal(raw.mhkv_change_batch_has_change_candidates_under(wholeStore, 'any', null), true);
  assert.throws(
    () => raw.mhkv_change_batch_has_change_candidate({} as typeof names, 'any'),
    TypeError,
  );
});

test('raw external-change settings reach the configuration', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhkv-external-'));
  try {
    const openStatus = (externalChanges: bigint): number => {
      const cfg = raw.mhkv_configuration_create(dir, rawModule.MHKV_MODE_MULTI_PROCESS);
      raw.mhkv_configuration_set_external_changes(cfg, externalChanges);
      const opened = raw.mhkv_store_open(cfg);
      raw.mhkv_configuration_destroy(cfg);
      if (opened.store) {
        raw.mhkv_store_close(opened.store);
        raw.mhkv_store_destroy(opened.store);
      }
      return opened.status;
    };
    assert.equal(openStatus(rawModule.MHKV_EXTERNAL_CHANGES_DEFAULT), rawModule.MHKV_OK);
    assert.equal(openStatus(raw.mhkv_external_changes_notifications_only()), rawModule.MHKV_OK);
    assert.equal(openStatus(raw.mhkv_external_changes_manual()), rawModule.MHKV_OK);
    assert.equal(openStatus(raw.mhkv_external_changes_polling(0.5, true)), rawModule.MHKV_OK);
    assert.equal(
      openStatus(raw.mhkv_external_changes_polling(-1, false)),
      rawModule.MHKV_INVALID_ARGUMENT,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('raw mhkv_store_with_exclusive_lock catches and rethrows JS exceptions', () => {
  const cfg = raw.mhkv_configuration_create_temporary();
  const opened = raw.mhkv_store_open(cfg);
  raw.mhkv_configuration_destroy(cfg);
  assert.equal(opened.status, 0);
  assert.ok(opened.store);

  try {
    assert.throws(() => {
      raw.mhkv_store_with_exclusive_lock(opened.store!, () => {
        throw new Error('raw-lock-boom');
      });
    }, /raw-lock-boom/);
  } finally {
    raw.mhkv_store_close(opened.store!);
    raw.mhkv_store_destroy(opened.store!);
  }
});

test('loadNodeBackend refuses to load a library with mismatched ABI version', (t) => {
  const cc = process.env.CC || (process.platform === 'darwin' ? 'clang' : 'cc');
  try {
    execFileSync(cc, ['--version'], { stdio: 'ignore' });
  } catch {
    t.skip(`No C compiler (${cc}) available in this runtime-only environment`);
    return;
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mhkv-abi-'));
  try {
    const cFile = path.join(tmpDir, 'bad_abi.c');
    const libFile = path.join(
      tmpDir,
      process.platform === 'darwin' ? 'libbad.dylib' : 'libbad.so',
    );
    fs.writeFileSync(
      cFile,
      '#include <stdint.h>\nuint32_t mhkv_abi_version(void) { return 999999U; }\n',
    );
    const flags =
      process.platform === 'darwin'
        ? ['-dynamiclib', cFile, '-o', libFile]
        : ['-shared', '-fPIC', cFile, '-o', libFile];
    execFileSync(cc, flags, { stdio: 'inherit' });

    assert.throws(() => loadNodeBackend({ libraryPath: libFile }), /ABI version mismatch/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
