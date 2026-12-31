import { MHKV_OK, MHKV_SYNC_FAILED, type MHKVRaw, type StoreHandle } from 'mhkv-core/raw';

export interface BrowserRaw {
  readonly raw: MHKVRaw;
  /** Closes every store, which has to come before their files are let go of. */
  closeStores(): void;
}

/** The functions of the module, and what is different about a few of them in a browser. */
export function createBrowserRaw(module: MHKVRaw): BrowserRaw {
  const stores = new Set<StoreHandle>();
  const raw: MHKVRaw = {
    ...module,
    mhkv_store_open(configuration) {
      const opened = module.mhkv_store_open(configuration);
      if (opened.store) stores.add(opened.store);
      return opened;
    },
    mhkv_store_destroy(store) {
      if (store) stores.delete(store);
      module.mhkv_store_destroy(store);
    },
    // IndexedDB only saves asynchronously, so no call can say that a store has reached the disk.
    mhkv_store_sync(store) {
      const status = module.mhkv_store_sync(store);
      return status === MHKV_OK ? MHKV_SYNC_FAILED : status;
    },
    mhkv_status_message: (status) =>
      status === MHKV_SYNC_FAILED
        ? 'A browser saves files asynchronously. Await flush() instead.'
        : module.mhkv_status_message(status),
  };
  return { raw, closeStores: () => stores.forEach((store) => module.mhkv_store_close(store)) };
}
