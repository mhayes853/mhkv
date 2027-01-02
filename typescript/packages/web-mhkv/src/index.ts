import { createMHKV, type MHKVClient, MMKVStore } from 'mhkv-core';
import { loadWebBackend, type WebBackend, type WebBackendOptions } from './raw.js';

export * from 'mhkv-core';
export {
  loadWebBackend,
  StorageInUseError,
  type ModuleSource,
  type WebBackend,
  type WebBackendOptions,
} from './raw.js';

/** Its stores have no `sync()`, as a browser saves asynchronously. Await `flush()` instead. */
export interface WebMHKV extends MHKVClient<MMKVStore>, Pick<WebBackend, 'flush' | 'close'> {}

const DEFAULT_DIRECTORY = '/mmkv';

/**
 * Loads the package, after which every call but `flush()` and `close()` is synchronous.
 *
 * Call it once, from a page or a dedicated worker, and share what it returns:
 *
 * ```ts
 * const { createMMKV } = await loadMHKV();
 * export const storage = createMMKV();
 * ```
 *
 * Throws a `StorageInUseError` if another tab or worker has the files open.
 */
export async function loadMHKV(options?: WebBackendOptions): Promise<WebMHKV> {
  const { raw, flush, close } = await loadWebBackend(options);
  const client = createMHKV(raw, {
    defaultDirectory: () => DEFAULT_DIRECTORY,
    storeClass: MMKVStore,
  });
  return { ...client, flush, close };
}
