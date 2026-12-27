import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { MHKV_RAW_FUNCTIONS } from 'mhkv-core/raw';

const here = path.dirname(fileURLToPath(import.meta.url));

function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'swift', 'Sources', 'CMHKV', 'include', 'mhkv.h'))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Could not locate repo root from ${start}`);
}

const repoRoot = findRepoRoot(here);
const headerPath = path.join(repoRoot, 'swift', 'Sources', 'CMHKV', 'include', 'mhkv.h');
const hostObjectPath = path.join(
  repoRoot,
  'typescript',
  'packages',
  'react-native-mhkv',
  'cpp',
  'MHKVHostObject.cpp',
);

test('C++ JSI HostObject registers every function declared in mhkv.h', () => {
  const headerSource = fs.readFileSync(headerPath, 'utf8').replace(/\/\/[^\n]*/g, '');
  const declared = new Set<string>();
  for (const match of headerSource.matchAll(/\b(mhkv_[a-z0-9_]+)\s*\(/g)) {
    const name = match[1];
    if (!name) continue;
    const before = headerSource.slice(Math.max(0, (match.index ?? 0) - 4), match.index ?? 0);
    if (before.includes('(*')) continue;
    declared.add(name);
  }

  const cppSource = fs.readFileSync(hostObjectPath, 'utf8');
  const registered = new Set<string>();
  for (const match of cppSource.matchAll(
    /add(?:Store(?:Op|Set|Get))?(?:<[^>]+>)?\(\s*"(mhkv_[a-z0-9_]+)"/g,
  )) {
    if (match[1]) registered.add(match[1]);
  }

  const missing = [...declared].filter((fn) => !registered.has(fn)).sort();
  const extra = [...registered].filter((fn) => !declared.has(fn)).sort();

  expect(missing, `Functions declared in mhkv.h missing from MHKVHostObject.cpp: ${missing.join(', ')}`).toStrictEqual([]);
  expect(extra, `Extra functions registered in MHKVHostObject.cpp: ${extra.join(', ')}`).toStrictEqual([]);
  expect(registered.size).toBe(MHKV_RAW_FUNCTIONS.length);
});

test('C++ JSI HostObject verifies mhkv_abi_version() on install', () => {
  const cppSource = fs.readFileSync(hostObjectPath, 'utf8');
  expect(cppSource).toMatch(/mhkv_abi_version\(\)/);
  expect(cppSource).toMatch(/MHKV_ABI_VERSION/);
});

test('C++ JSI HostObject compiles cleanly against React Native JSI headers and mhkv.h', () => {
  const rnReactCommon = path.join(repoRoot, 'typescript', 'node_modules', 'react-native', 'ReactCommon');
  if (!fs.existsSync(path.join(rnReactCommon, 'jsi', 'jsi', 'jsi.h'))) {
    return;
  }
  const cxx = process.env.CXX || (process.platform === 'darwin' ? 'clang++' : 'c++');
  execFileSync(
    cxx,
    [
      '-std=c++20',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-fsyntax-only',
      `-I${path.join(repoRoot, 'swift', 'Sources', 'CMHKV', 'include')}`,
      `-I${path.dirname(hostObjectPath)}`,
      `-I${rnReactCommon}`,
      `-I${path.join(rnReactCommon, 'jsi')}`,
      `-I${path.join(rnReactCommon, 'callinvoker')}`,
      hostObjectPath,
    ],
    { stdio: 'inherit' },
  );
});
