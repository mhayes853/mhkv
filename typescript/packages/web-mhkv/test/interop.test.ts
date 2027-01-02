import fs from 'node:fs';
import path from 'node:path';
import { createMHKV } from 'mhkv-core';
import { test } from 'vitest';
import { exchangeWithSwift } from '../../../test-support/interop.js';
import { FileSystem } from '../src/files/file-system.js';
import { instantiate } from '../src/wasm/module.js';
import { module } from './support/module.js';

const directory = process.env.MHKV_INTEROP_DIRECTORY;

/** Copies the files that Swift wrote, as a browser has no other way to get them. */
const swiftStores = (): FileSystem =>
  new FileSystem(
    fs
      .readdirSync(directory!)
      .filter((name) => name.startsWith('written-by-swift'))
      .map((name) => [`stores/${name}`, fs.readFileSync(path.join(directory!, name))]),
  );

function copyToSwift(files: FileSystem, prefix: string): void {
  for (const [name] of files.list('/stores')) {
    if (!name.startsWith(prefix)) continue;
    const stored = files.fileAt(`/stores/${name}`)!;
    const contents = new Uint8Array(stored.size);
    stored.read(contents, 0);
    fs.writeFileSync(path.join(directory!, name), contents);
  }
}

test.skipIf(!directory)('reads what Swift wrote and writes the same for Swift to read', async () => {
  const files = swiftStores();
  const mhkv = createMHKV(await instantiate(module, files));
  exchangeWithSwift(mhkv, '/stores', 'written-by-web');
  copyToSwift(files, 'written-by-web');
});
