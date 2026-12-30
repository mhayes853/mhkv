import fs from 'node:fs';
import path from 'node:path';
import {
  type BindingHost,
  testChanges,
  testRaw,
  testStores,
} from '../../../test-support/binding/index.js';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import * as mhkv from '../src/index.js';

const load = async (): Promise<BindingHost> => ({
  mhkv,
  newDirectory: temporaryDirectory,
  async corrupt(directory, id) {
    const file = path.join(directory, id);
    const contents = fs.readFileSync(file);
    // MMKV checksums what is used of a file, not the space after it.
    contents[5]! ^= 0xff;
    fs.writeFileSync(file, contents);
    return mhkv;
  },
});

testStores(load);
testChanges(load);
testRaw(load);
