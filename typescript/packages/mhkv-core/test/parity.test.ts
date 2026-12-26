import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as rawMod from '../src/raw.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from both src/ and dist-test/test/.
function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, 'swift', 'Sources', 'CMHKV', 'include', 'mhkv.h');
    if (fs.existsSync(candidate)) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Could not locate swift/Sources/CMHKV/include/mhkv.h from ${start}`);
}

const headerPath = path.join(
  findRepoRoot(here),
  'swift',
  'Sources',
  'CMHKV',
  'include',
  'mhkv.h',
);
const headerSource = fs.readFileSync(headerPath, 'utf8');

function extractDeclaredFunctions(source: string): string[] {
  // Strip single-line comments so doc comments referencing mhkv_* names aren't matched.
  const withoutComments = source.replace(/\/\/[^\n]*/g, '');
  const names = new Set<string>();
  const re = /\b(mhkv_[a-z0-9_]+)\s*\(/g;
  for (const match of withoutComments.matchAll(re)) {
    const name = match[1];
    if (!name) continue;
    // Skip function pointer typedef names (e.g. `typedef void (*mhkv_change_callback)(`).
    const before = withoutComments.slice(Math.max(0, (match.index ?? 0) - 4), match.index ?? 0);
    if (before.includes('(*')) {
      continue;
    }
    names.add(name);
  }
  return [...names].sort();
}

function extractDefinedConstants(source: string): Map<string, string> {
  const result = new Map<string, string>();
  const re = /^#define\s+(MHKV_[A-Z0-9_]+)\s+([^\s/]+)/gm;
  for (const match of source.matchAll(re)) {
    const name = match[1];
    const value = match[2]?.replace(/^\((.*)\)$/, '$1');
    if (name && value && name !== 'MHKV_H') {
      result.set(name, value);
    }
  }
  return result;
}

test('MHKV_RAW_FUNCTIONS matches every function declared in mhkv.h', () => {
  const headerFunctions = extractDeclaredFunctions(headerSource);
  const tsFunctions: string[] = [...rawMod.MHKV_RAW_FUNCTIONS].sort();

  const missingInTs = headerFunctions.filter((fn) => !tsFunctions.includes(fn));
  const extraInTs = tsFunctions.filter((fn) => !headerFunctions.includes(fn));

  assert.deepEqual(
    missingInTs,
    [],
    `Functions declared in mhkv.h but missing from MHKV_RAW_FUNCTIONS: ${missingInTs.join(', ')}`,
  );
  assert.deepEqual(
    extraInTs,
    [],
    `Functions in MHKV_RAW_FUNCTIONS not found in mhkv.h: ${extraInTs.join(', ')}`,
  );
});

test('raw module exports every MHKV_* constant from mhkv.h with matching value', () => {
  const constants = extractDefinedConstants(headerSource);
  assert.ok(constants.size > 0, 'Expected MHKV_* constants in mhkv.h');

  for (const [name, rawLit] of constants) {
    assert.ok(name in rawMod, `Missing constant ${name} in mhkv-core/raw`);
    const actual = (rawMod as Record<string, unknown>)[name];
    if (rawLit.endsWith('ULL')) {
      assert.equal(actual, BigInt(rawLit.slice(0, -3)), `Constant ${name} mismatch`);
    } else {
      assert.equal(actual, Number(rawLit), `Constant ${name} mismatch`);
    }
  }
});
