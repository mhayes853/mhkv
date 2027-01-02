import { expect, test, vi } from 'vitest';
import { declaredFunctions } from '../../../test-support/header.js';
import { FileSystem } from '../src/files/file-system.js';
import { compile, instantiate } from '../src/wasm/module.js';
import { module } from './support/module.js';

const loadRaw = () => instantiate(module, new FileSystem());

test('the module exports, and the raw layer wraps, every function of mhkv.h', async () => {
  const exported = WebAssembly.Module.exports(module).map(({ name }) => name);
  expect(exported).toEqual(expect.arrayContaining(declaredFunctions));
  expect(Object.keys(await loadRaw()).sort()).toStrictEqual(declaredFunctions);
});

test('values larger than memory set aside for calls do not leak', async () => {
  const raw = await loadRaw();
  const store = raw.mhkv_store_open(raw.mhkv_configuration_create_temporary()).store!;
  const large = new Uint8Array(1_000_000).fill(1);
  const bytesInUse = vi.fn(() => raw.mhkv_store_get_bytes(store, 'large')!.buffer.byteLength);
  raw.mhkv_store_set_bytes(store, 'large', large, 0n);
  // A leak of a megabyte each time would pass the four gigabytes that memory can grow to.
  for (let round = 0; round < 5000; round++) bytesInUse();
  expect(bytesInUse).toHaveLastReturnedWith(1_000_000);
});

test('a module is loaded from a URL, whatever type the server gives it', async () => {
  const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  for (const type of ['application/wasm', 'application/octet-stream']) {
    vi.stubGlobal('fetch', async () => new Response(bytes, { headers: { 'Content-Type': type } }));
    expect(await compile('https://example.com/mhkv.wasm')).toBeInstanceOf(WebAssembly.Module);
  }
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  await expect(compile('https://example.com/mhkv.wasm')).rejects.toThrow(/HTTP 404/);
  expect(await compile(bytes)).toBeInstanceOf(WebAssembly.Module);
});
