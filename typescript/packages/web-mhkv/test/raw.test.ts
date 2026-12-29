import { MHKV_CHANGE_LOCAL_KEYS, MHKV_WHOLE_STORE_REASON_NONE } from 'mhkv-core/raw';
import { expect, test, vi } from 'vitest';
import { declaredFunctions } from '../../../test-support/header.js';
import { FileSystem } from '../src/files/file-system.js';
import { MemoryVolume } from '../src/files/memory-volume.js';
import { compile, instantiate } from '../src/wasm/module.js';
import { module } from './support/module.js';

const loadRaw = () => instantiate(module, new FileSystem(new MemoryVolume()));

/** A raw layer with a temporary store. */
async function loadStore() {
  const raw = await loadRaw();
  const configuration = raw.mhkv_configuration_create_temporary();
  const store = raw.mhkv_store_open(configuration).store!;
  return { raw, configuration, store };
}

test('the module exports, and the raw layer wraps, every function of mhkv.h', async () => {
  const exported = WebAssembly.Module.exports(module).map(({ name }) => name);
  expect(exported).toEqual(expect.arrayContaining(declaredFunctions));
  expect(Object.keys(await loadRaw()).sort()).toStrictEqual(declaredFunctions);
});

test('a handle works until it is destroyed, which is harmless twice', async () => {
  const { raw, configuration, store } = await loadStore();
  expect(raw.mhkv_configuration_directory(configuration)).toMatch(/^\/tmp\//);
  expect(() => raw.mhkv_store_count(configuration as never)).toThrow('Invalid MHKV handle');
  expect(() => raw.mhkv_store_count({} as never)).toThrow(TypeError);
  raw.mhkv_configuration_destroy(configuration);
  raw.mhkv_configuration_destroy(configuration);
  raw.mhkv_configuration_destroy(null);
  expect(() => raw.mhkv_store_open(configuration)).toThrow('already destroyed');
  raw.mhkv_store_destroy(store);
  raw.mhkv_store_destroy(store);
  expect(() => raw.mhkv_store_count(store)).toThrow('already destroyed');
});

test('arguments of the wrong type are rejected', async () => {
  const { raw, store } = await loadStore();
  const invalid: [() => unknown, ErrorConstructor][] = [
    [() => raw.mhkv_store_get_bool(store, 1 as never), TypeError],
    [() => raw.mhkv_store_set_bool(store, 'key', 1 as never, 0n), TypeError],
    [() => raw.mhkv_store_set_int32(store, 'key', '1' as never, 0n), TypeError],
    [() => raw.mhkv_store_set_int64(store, 'key', 1 as never, 0n), TypeError],
    [() => raw.mhkv_store_set_int64(store, 'key', 2n ** 63n, 0n), RangeError],
    [() => raw.mhkv_store_set_uint64(store, 'key', -1n, 0n), RangeError],
    [() => raw.mhkv_store_set_bytes(store, 'key', [1] as never, 0n), TypeError],
    [() => raw.mhkv_store_set_strings(store, 'key', ['\0'], 0n), TypeError],
    [() => raw.mhkv_store_set_strings(store, 'key', 'text' as never, 0n), TypeError],
    [() => raw.mhkv_store_subscribe(store, null as never), TypeError],
  ];
  for (const [call, type] of invalid) expect(call, String(call)).toThrow(type);
  expect(raw.mhkv_store_count(store)).toBe(0);
});

test('a change batch made by the caller is read, and what is not one is rejected', async () => {
  const raw = await loadRaw();
  const batch = {
    kind: MHKV_CHANGE_LOCAL_KEYS,
    wholeStoreReason: MHKV_WHOLE_STORE_REASON_NONE,
    isExternal: false,
    keys: ['', 'user.name'],
  };
  expect(raw.mhkv_change_batch_has_change_candidate(batch, '')).toBe(true);
  expect(raw.mhkv_change_batch_has_change_candidate(batch, 'user')).toBe(false);
  expect(raw.mhkv_change_batch_has_change_candidates_under(batch, 'user', null)).toBe(true);
  expect(() => raw.mhkv_change_batch_has_change_candidate({} as typeof batch, 'user')).toThrow(
    TypeError,
  );
});

test('values larger than memory set aside for calls do not leak', async () => {
  const { raw, store } = await loadStore();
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
