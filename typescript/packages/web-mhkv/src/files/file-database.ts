import type { FileChanges } from './file-changes.js';
import { BLOCK_SIZE } from './file-changes.js';
import { MemoryFile } from './memory-volume.js';
import type { StoredFile } from './volume.js';

interface SavedFile {
  readonly path: string;
  readonly size: number;
}

/** A piece of a file. One that was never written is not saved, and is zeros. */
interface SavedBlock {
  readonly path: string;
  readonly index: number;
  readonly bytes: Uint8Array;
}

const VERSION = 1;
const FILES = 'files';
const BLOCKS = 'blocks';
const FLUSHES = 'flushes';

function resultOf<Value>(request: IDBRequest<Value>): Promise<Value> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function endOf(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up saving'));
  });
}

/** The files of a storage, in IndexedDB. */
export class FileDatabase {
  readonly #database: IDBDatabase;

  private constructor(database: IDBDatabase) {
    this.#database = database;
  }

  static async open(name: string): Promise<FileDatabase> {
    const request = indexedDB.open(name, VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILES, { keyPath: 'path' });
      request.result.createObjectStore(BLOCKS, { keyPath: ['path', 'index'] });
      request.result.createObjectStore(FLUSHES);
    };
    return new FileDatabase(await resultOf(request));
  }

  async read(): Promise<Map<string, MemoryFile>> {
    const transaction = this.#database.transaction([FILES, BLOCKS]);
    const [files, blocks] = await Promise.all([
      resultOf<SavedFile[]>(transaction.objectStore(FILES).getAll()),
      resultOf<SavedBlock[]>(transaction.objectStore(BLOCKS).getAll()),
    ]);
    const contents = new Map(files.map(({ path, size }) => [path, new Uint8Array(size)]));
    for (const { path, index, bytes } of blocks) contents.get(path)!.set(bytes, index * BLOCK_SIZE);
    return new Map([...contents].map(([path, bytes]) => [path, new MemoryFile(bytes)]));
  }

  /**
   * Saves the changes of `files`, by path, all of them or none. A path that has no file is one that
   * was removed. The contents are read before this returns.
   */
  save(
    changes: ReadonlyMap<string, FileChanges>,
    files: ReadonlyMap<string, StoredFile>,
    durability: IDBTransactionDurability,
  ): Promise<void> {
    const transaction = this.#database.transaction([FILES, BLOCKS, FLUSHES], 'readwrite', {
      durability,
    });
    const end = endOf(transaction);
    try {
      for (const [path, change] of changes) saveFile(transaction, path, files.get(path), change);
      // A transaction that writes nothing may not have the drive write out the ones before it.
      if (durability === 'strict') transaction.objectStore(FLUSHES).put(0, 0);
      transaction.commit();
    } catch (error) {
      // It would save what it was given until then.
      transaction.abort();
      return end.catch(() => Promise.reject(error as Error));
    }
    return end;
  }

  close(): void {
    this.#database.close();
  }
}

function saveFile(
  transaction: IDBTransaction,
  path: string,
  file: StoredFile | undefined,
  { blocks, obsoleteFrom }: FileChanges,
): void {
  const savedFiles = transaction.objectStore(FILES);
  const savedBlocks = transaction.objectStore(BLOCKS);
  if (obsoleteFrom !== Infinity) {
    savedBlocks.delete(IDBKeyRange.bound([path, obsoleteFrom], [path, Infinity]));
  }
  if (!file) {
    savedFiles.delete(path);
    return;
  }
  savedFiles.put({ path, size: file.size } satisfies SavedFile);
  for (const index of blocks) {
    const at = index * BLOCK_SIZE;
    if (at >= file.size) continue;
    const bytes = new Uint8Array(Math.min(BLOCK_SIZE, file.size - at));
    file.read(bytes, at);
    savedBlocks.put({ path, index, bytes } satisfies SavedBlock);
  }
}
