import fs from 'node:fs';
import path from 'node:path';
import { createMHKV, type MHKVClient, Mode } from 'mhkv-core';
import { expect, test } from 'vitest';
import { interopValues } from '../../../test-support/interop.js';
import { FileSystem } from '../src/files/file-system.js';
import { MemoryVolume } from '../src/files/memory-volume.js';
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

/** Copies the files that Swift wrote into a volume, as a browser has no other way to get them. */
function volumeWithSwiftStores(): MemoryVolume {
  const volume = new MemoryVolume();
  for (const name of fs.readdirSync(directory!)) {
    if (!name.startsWith('written-by-swift')) continue;
    const contents = fs.readFileSync(path.join(directory!, name));
    volume.create(`stores/${name}`).write(contents, 0);
  }
  return volume;
}

function copyToSwift(volume: MemoryVolume, prefix: string): void {
  for (const [file, stored] of volume.files) {
    const name = path.basename(file);
    if (!name.startsWith(prefix)) continue;
    const contents = new Uint8Array(stored.size);
    stored.read(contents, 0);
    fs.writeFileSync(path.join(directory!, name), contents);
  }
}

test.skipIf(!directory)('reads what Swift wrote and writes the same for Swift to read', async () => {
  const volume = volumeWithSwiftStores();
  const mhkv = createMHKV(await instantiate(module, new FileSystem(volume)));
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
  copyToSwift(volume, 'written-by-web');
});
