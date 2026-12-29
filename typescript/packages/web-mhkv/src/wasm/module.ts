import type { MHKVRaw } from 'mhkv-core/raw';
import type { FileSystem } from '../files/file-system.js';
import { createBindings } from './bindings.js';
import { Callbacks } from './callbacks.js';
import { Caller } from './caller.js';
import type { Exports } from './exports.js';
import { Memory } from './memory.js';
import { Scratch } from './scratch.js';
import { createWASI } from './wasi.js';

/** Where to load mhkv.wasm from, or its bytes, or the module itself. */
export type ModuleSource = string | URL | BufferSource | WebAssembly.Module;

export async function compile(source: ModuleSource): Promise<WebAssembly.Module> {
  if (source instanceof WebAssembly.Module) return source;
  if (typeof source !== 'string' && !(source instanceof URL)) return WebAssembly.compile(source);
  const response = await fetch(source);
  if (!response.ok) throw new Error(`Could not load ${source}: HTTP ${response.status}`);
  // Compiling a module as it arrives needs a server that names its type.
  const type = response.headers.get('Content-Type');
  return type?.startsWith('application/wasm')
    ? WebAssembly.compileStreaming(response)
    : WebAssembly.compile(await response.arrayBuffer());
}

/** Runs the module over `files`, and returns the functions of `mhkv.h`. */
export async function instantiate(
  module: WebAssembly.Module,
  files: FileSystem,
): Promise<MHKVRaw> {
  // The imports need the memory of the instance that is made with them.
  let memory!: Memory;
  const callbacks = new Callbacks(() => memory);
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: createWASI(files, () => memory),
    mhkv: callbacks.imports,
  });
  const exports = instance.exports as unknown as Exports;
  memory = new Memory(exports.memory);
  exports._initialize();
  const caller = new Caller(exports, memory, new Scratch(memory, exports));
  return createBindings(caller, callbacks);
}
