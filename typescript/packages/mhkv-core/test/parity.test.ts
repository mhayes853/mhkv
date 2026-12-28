import { expect, test } from 'vitest';
import { declaredFunctions, definedConstants } from '../../../test-support/header.js';
import * as raw from '../src/raw.js';

// A backend that lacks one of MHKV_RAW_FUNCTIONS does not load, so this covers every raw layer.
test('MHKV_RAW_FUNCTIONS names every function declared in mhkv.h', () => {
  expect(declaredFunctions).toContain('mhkv_store_open');
  expect([...raw.MHKV_RAW_FUNCTIONS].sort()).toStrictEqual(declaredFunctions);
});

test('the raw module exports every constant defined in mhkv.h with its value', () => {
  expect(definedConstants).toHaveProperty('MHKV_OK', 0);
  expect({ ...raw }).toMatchObject(definedConstants);
});
