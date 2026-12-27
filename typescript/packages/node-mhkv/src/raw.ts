import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertBackendCompatible, type MHKVRaw } from 'mhkv-core/raw';

export * from 'mhkv-core/raw';

export interface NodeBackendOptions {
  /** Override path to `libmhkv.so` / `libmhkv.dylib`. */
  readonly libraryPath?: string;
}

interface NativeAddon {
  loadLibrary(libraryPath: string): MHKVRaw;
}

const require = createRequire(import.meta.url);
const packageRoot = path.resolve(fileURLToPath(import.meta.url), '../..');

function defaultLibraryPath(): string {
  const directory = process.env.MHKV_LIB_DIR || path.join(packageRoot, 'lib');
  return path.join(directory, process.platform === 'darwin' ? 'libmhkv.dylib' : 'libmhkv.so');
}

/** Loads the Node-API raw backend against `libmhkv.{so,dylib}` and verifies ABI version. */
export function loadNodeBackend(options?: NodeBackendOptions): MHKVRaw {
  const addon = require(path.join(packageRoot, 'native', 'build', 'mhkv.node')) as NativeAddon;
  const raw = addon.loadLibrary(options?.libraryPath ?? defaultLibraryPath());
  assertBackendCompatible(raw);
  return raw;
}
