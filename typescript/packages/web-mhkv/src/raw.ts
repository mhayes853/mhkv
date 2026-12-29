import {
  assertBackendCompatible,
  MHKV_OK,
  MHKV_SYNC_FAILED,
  type MHKVRaw,
} from 'mhkv-core/raw';
import { FileSystem } from './files/file-system.js';
import { IndexedDBVolume } from './files/indexeddb-volume.js';
import { OpenStores } from './open-stores.js';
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

  const openingVolume = IndexedDBVolume.open(storage);
  // Awaited once the module is there, which takes longer.
  openingVolume.catch(() => {});
  try {
    const module = await compile(wasm);
    const volume = await openingVolume;
    const all = await instantiate(module, new FileSystem(volume));
    assertBackendCompatible(all);
    const stores = new OpenStores();
    const raw = stores.track(withoutSync(all));
    return {
      raw,
      flush: () => volume.flush(),
      async close() {
        stores.closeAll(raw);
        await volume.close();
      },
    };
  } catch (error) {
    await openingVolume.then((opened) => opened.close()).catch(() => {});
    throw error;
  }
}

/** IndexedDB only saves asynchronously, so no call can say that a store has reached the disk. */
function withoutSync(raw: MHKVRaw): MHKVRaw {
  return {
    ...raw,
    mhkv_store_sync(store) {
      const status = raw.mhkv_store_sync(store);
      return status === MHKV_OK ? MHKV_SYNC_FAILED : status;
    },
    mhkv_status_message: (status) =>
      status === MHKV_SYNC_FAILED
        ? 'A browser saves files asynchronously. Await flush() instead.'
        : raw.mhkv_status_message(status),
  };
}
