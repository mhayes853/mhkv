import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MHKV_RAW_FUNCTIONS } from 'mhkv-core/raw';
import { expect, test } from 'vitest';
import { headerDirectory } from '../../../test-support/header.js';

const hostObject = fileURLToPath(new URL('../cpp/MHKVHostObject.cpp', import.meta.url));
const reactCommon = fileURLToPath(
  new URL('../../../node_modules/react-native/ReactCommon', import.meta.url),
);

test('the JSI host object registers every raw function', () => {
  const source = fs.readFileSync(hostObject, 'utf8');
  const registered = source.matchAll(
    /add(?:Store(?:Op|Set|Get))?(?:<[^>]+>)?\(\s*"(mhkv_[a-z0-9_]+)"/g,
  );
  expect([...registered].map((match) => match[1]).sort()).toStrictEqual(
    [...MHKV_RAW_FUNCTIONS].sort(),
  );
});

test('the JSI host object compiles against the headers of React Native and mhkv.h', () => {
  const includes = [
    headerDirectory,
    reactCommon,
    `${reactCommon}/jsi`,
    `${reactCommon}/callinvoker`,
  ];
  execFileSync(
    process.env.CXX || 'c++',
    [
      '-std=c++20',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-fsyntax-only',
      ...includes.map((directory) => `-I${directory}`),
      hostObject,
    ],
    { stdio: 'inherit' },
  );
});
