import fs from 'node:fs';
import path from 'node:path';
import { createMHKV, type MHKVClient, Mode } from 'mhkv-core';
import { expect, test } from 'vitest';
import { interopValues } from '../../../test-support/interop.js';
import { FileSystem } from '../src/files/file-system.js';
import { instantiate } from '../src/wasm/module.js';
import { module } from './support/module.js';

const directory = process.env.MHKV_INTEROP_DIRECTORY;

function openInterop(mhkv: MHKVClient, id: string, encrypted: boolean) {
  return mhkv.open({
    directory: '/stores',
    mode: Mode.SINGLE_PROCESS,
    id: encrypted ? `${id}-encrypted` : id,
    encryption: encrypted ? { cipher: 'aes256', key: 'interop-secret' } : undefined,
  });
}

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
  for (const encrypted of [false, true]) {
    using fromSwift = openInterop(mhkv, 'written-by-swift', encrypted);
    using toSwift = openInterop(mhkv, 'written-by-web', encrypted);
    for (const [key, value] of interopValues) {
      expect(fromSwift.get(key), key.name).toStrictEqual(value);
      expect(toSwift.set(key, value), key.name).toBe(true);
    }
    expect(fromSwift.count).toBe(interopValues.length);
    expect(toSwift.count).toBe(interopValues.length);
  }
  copyToSwift(files, 'written-by-web');
});
