import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { loadNodeBackend } from '../src/index.js';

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
