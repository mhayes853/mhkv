import type { MemoryFile } from './entries.js';
import type { FileSystem } from './file-system.js';

/** The size of the pieces that a file is saved in, so that a small write does not save all of it. */
export const BLOCK_SIZE = 16_384;

/** The blocks of each file that changed, by path. Some can be past the end of the file by now. */
export type ChangedBlocks = ReadonlyMap<string, ReadonlySet<number>>;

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

  /** The contents of every file, by path. */
  async read(): Promise<Map<string, Uint8Array>> {
    const transaction = this.#database.transaction([FILES, BLOCKS]);
    const [files, blocks] = await Promise.all([
      resultOf<SavedFile[]>(transaction.objectStore(FILES).getAll()),
      resultOf<SavedBlock[]>(transaction.objectStore(BLOCKS).getAll()),
    ]);
    const contents = new Map(files.map(({ path, size }) => [path, new Uint8Array(size)]));
    for (const { path, index, bytes } of blocks) contents.get(path)!.set(bytes, index * BLOCK_SIZE);
    return contents;
  }

  /**
   * Saves what changed about `files`, all of it or nothing. A path that has no file is one that was
   * removed. The contents are read before this returns.
   */
  save(
    changed: ChangedBlocks,
    files: FileSystem,
    durability: IDBTransactionDurability,
  ): Promise<void> {
    const transaction = this.#database.transaction([FILES, BLOCKS, FLUSHES], 'readwrite', {
      durability,
    });
    const end = endOf(transaction);
    try {
      for (const [path, blocks] of changed) saveFile(transaction, path, files.fileAt(path), blocks);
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
  file: MemoryFile | undefined,
  blocks: ReadonlySet<number>,
): void {
  const savedFiles = transaction.objectStore(FILES);
  const savedBlocks = transaction.objectStore(BLOCKS);
  const end = Math.ceil((file?.size ?? 0) / BLOCK_SIZE);
  savedBlocks.delete(IDBKeyRange.bound([path, end], [path, Infinity]));
  if (!file) {
    savedFiles.delete(path);
    return;
  }
  savedFiles.put({ path, size: file.size } satisfies SavedFile);
  for (const index of blocks) {
    if (index >= end) continue;
    const at = index * BLOCK_SIZE;
    const bytes = new Uint8Array(Math.min(BLOCK_SIZE, file.size - at));
    file.read(bytes, at);
    savedBlocks.put({ path, index, bytes } satisfies SavedBlock);
  }
}
