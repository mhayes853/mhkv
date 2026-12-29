import { throwIfNotOk } from './errors.js';
import type { MHKVRaw, StoreHandle } from './raw.js';
import { MMKVStore, type StoreMetadata } from './store.js';

/** A store of a platform that can write its files to disk while the caller waits, unlike a browser. */
export class SyncableMMKVStore extends MMKVStore {
  readonly #raw: MHKVRaw;
  readonly #handle: StoreHandle;

  /** @internal */
  constructor(raw: MHKVRaw, handle: StoreHandle, metadata: StoreMetadata) {
    super(raw, handle, metadata);
    this.#raw = raw;
    this.#handle = handle;
  }

  /** Writes the contents to disk before returning; throws an `MMKVError` when that fails. */
  sync(): void {
    throwIfNotOk(this.#raw, this.#raw.mhkv_store_sync(this.#handle));
  }
}
