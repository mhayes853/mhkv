import { test } from 'vitest';
import { exchangeWithSwift } from '../../../test-support/interop.js';
import * as mhkv from '../src/index.js';

const directory = process.env.MHKV_INTEROP_DIRECTORY;

test.skipIf(!directory)('reads what Swift wrote and writes the same for Swift to read', () => {
  exchangeWithSwift(mhkv, directory!, 'written-by-typescript');
});
