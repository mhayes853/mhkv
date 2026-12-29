import type { MHKVRaw, StoreHandle } from 'mhkv-core/raw';

/** Knows the stores that are open, so that they can be closed before their files are let go of. */
export class OpenStores {
  readonly #stores = new Set<StoreHandle>();

  /** The functions of `raw`, with those that make and destroy a store telling of it. */
  track(raw: MHKVRaw): MHKVRaw {
    return {
      ...raw,
      mhkv_store_open: (configuration) => {
        const opened = raw.mhkv_store_open(configuration);
        if (opened.store) this.#stores.add(opened.store);
        return opened;
      },
      mhkv_store_destroy: (store) => {
        if (store) this.#stores.delete(store);
        raw.mhkv_store_destroy(store);
      },
    };
  }

  closeAll(raw: MHKVRaw): void {
    for (const store of this.#stores) raw.mhkv_store_close(store);
  }
}
