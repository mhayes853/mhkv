import { IDBFactory, IDBKeyRange, IDBTransaction } from 'fake-indexeddb';
import { onTestFinished, vi } from 'vitest';
import { loadMHKV, type WebBackendOptions, type WebMHKV } from '../../src/index.js';
import { FakeLocks } from './locks.js';
import { module } from './module.js';

/** How `fake-indexeddb` ends a transaction with an error of the browser's own. */
interface Aborting extends IDBTransaction {
  _abort(name: string): void;
}

interface SavedBlock {
  readonly index: number;
  readonly bytes: Uint8Array;
}

const resultOf = <Value>(request: IDBRequest<Value>): Promise<Value> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** An origin of a browser, whose files are there each time the package is loaded in it. */
export class FakeBrowser {
  readonly #indexedDB = new IDBFactory();
  /** Whether every save fails, as when the origin has used up its quota. */
  isFull = false;

  constructor() {
    vi.stubGlobal('indexedDB', this.#indexedDB);
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    vi.stubGlobal('navigator', { locks: new FakeLocks() });
    const { commit } = IDBTransaction.prototype;
    const isFull = () => this.isFull;
    vi.spyOn(IDBTransaction.prototype, 'commit').mockImplementation(function (this: Aborting) {
      if (isFull()) this._abort('QuotaExceededError');
      else commit.call(this);
    });
  }

  readonly load = async (options: WebBackendOptions = {}): Promise<WebMHKV> => {
    const mhkv = await loadMHKV({ wasm: module, ...options });
    onTestFinished(() => mhkv.close().catch(() => {}));
    return mhkv;
  };

  /** Whether something saved has `text` in it as it is. */
  async includes(text: string): Promise<boolean> {
    const blocks = await this.#blocks((store) => store.getAll());
    return (blocks as SavedBlock[]).some(({ bytes }) => Buffer.from(bytes).includes(text));
  }

  blockCount(): Promise<number> {
    return this.#blocks((store) => store.count());
  }

  /** Changes a byte at the start of every file. */
  async corrupt(at: number): Promise<void> {
    const blocks = (await this.#blocks((store) => store.getAll())) as SavedBlock[];
    for (const block of blocks.filter(({ index }) => index === 0)) {
      block.bytes[at]! ^= 0xff;
      await this.#blocks((store) => store.put(block));
    }
  }

  async #blocks<Value>(use: (store: IDBObjectStore) => IDBRequest<Value>): Promise<Value> {
    const database = await resultOf(this.#indexedDB.open('mhkv'));
    try {
      return await resultOf(
        use(database.transaction('blocks', 'readwrite').objectStore('blocks')),
      );
    } finally {
      database.close();
    }
  }
}
