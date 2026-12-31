import { assertBackendCompatible, type MHKVRaw } from 'mhkv-core/raw';
import { createBrowserRaw } from './browser-raw.js';
import { SavedFiles } from './files/saved-files.js';
import { compile, instantiate, type ModuleSource } from './wasm/module.js';

export * from 'mhkv-core/raw';
export { StorageInUseError } from './files/storage-lock.js';
export type { ModuleSource } from './wasm/module.js';

export interface WebBackendOptions {
  /**
   * The name of the database in IndexedDB that every store is kept in, which is `'mhkv'` by default.
   * One page or worker can have it open at a time, so give a worker that has stores of its own
   * another name.
   */
  readonly storage?: string;
  /** Where mhkv.wasm is, for a bundler that does not find it in the package by itself. */
  readonly wasm?: ModuleSource;
}

/** The functions of `mhkv.h`, and what the browser adds to them. */
export interface WebBackend {
  readonly raw: MHKVRaw;
  /**
   * Waits until everything written so far is on disk. What is written is saved a moment
   * later by itself, so this is for a write that must not be lost, or for a test.
   *
   * Rejects if the files could not be saved. The stores then still have what was written, but only
   * in memory, and the next write tries to save them again.
   */
  flush(): Promise<void>;
  /**
   * Closes every store, and lets go of the files once they are saved, so that another tab or a worker
   * can load them. Load the package again to use them here, as a store that is opened from this one
   * takes no writes.
   */
  close(): Promise<void>;
}

/**
 * Loads the WebAssembly backend, and reads the files that its stores are in.
 *
 * A write is in memory when it returns, and is saved to IndexedDB a moment later.
 *
 * Throws a `StorageInUseError` if another tab or worker has the files open.
 */
export async function loadWebBackend(options: WebBackendOptions = {}): Promise<WebBackend> {
  const { storage = 'mhkv' } = options;
  const wasm = options.wasm ?? new URL('../wasm/mhkv.wasm', import.meta.url);
  if (!globalThis.indexedDB || !globalThis.navigator?.locks) {
    throw new Error('web-mhkv needs IndexedDB and Web Locks, which a browser has in a secure context');
  }

  const compiling = compile(wasm);
  // It is awaited once the files are there, and may fail before that.
  compiling.catch(() => {});
  const files = await SavedFiles.open(storage);
  try {
    const module = await instantiate(await compiling, files.system);
    assertBackendCompatible(module);
    const { raw, closeStores } = createBrowserRaw(module);
    return {
      raw,
      flush: () => files.flush(),
      async close() {
        closeStores();
        await files.close();
      },
    };
  } catch (error) {
    await files.close().catch(() => {});
    throw error;
  }
}
