import { BLOCK_SIZE, type ChangedBlocks, FileDatabase } from './file-database.js';
import { Errno, FileError } from './file-error.js';
import { FileSystem } from './file-system.js';
import { lockStorage } from './storage-lock.js';

/**
 * Files that last. They are in memory, and saved to IndexedDB at the end of a turn that changes them.
 * A save has everything that was written until it began, so what is saved is always something that the
 * stores had.
 */
export class SavedFiles {
  readonly system: FileSystem;
  readonly #database: FileDatabase;
  readonly #unlock: () => void;
  #changed = new Map<string, Set<number>>();
  #isSaveDue = false;
  /** Ends when the last save does, whether or not it succeeded. */
  #lastSave: Promise<void> = Promise.resolve();
  #closing: Promise<void> | undefined;

  private constructor(
    database: FileDatabase,
    contents: Iterable<[path: string, Uint8Array]>,
    unlock: () => void,
  ) {
    this.#database = database;
    this.#unlock = unlock;
    this.system = new FileSystem(contents, (...change) => this.#noteChange(...change));
    globalThis.addEventListener?.('pagehide', this.#saveBeforeLeaving);
  }

  static async open(storage: string): Promise<SavedFiles> {
    const unlock = await lockStorage(storage);
    let database: FileDatabase | undefined;
    try {
      database = await FileDatabase.open(storage);
      return new SavedFiles(database, await database.read(), unlock);
    } catch (error) {
      database?.close();
      unlock();
      throw error;
    }
  }

  /** Has the drive write out everything that was written so far. */
  async flush(): Promise<void> {
    if (this.#closing) return this.#closing;
    await this.#save('strict');
  }

  /** Lets go of the files, after saving them, so that another page or worker can open them. */
  close(): Promise<void> {
    this.#closing ??= this.#save('strict').finally(() => {
      globalThis.removeEventListener?.('pagehide', this.#saveBeforeLeaving);
      // A store that is opened from here on finds no files, and cannot create any.
      this.system.clear();
      this.#database.close();
      this.#unlock();
    });
    return this.#closing;
  }

  #noteChange(path: string, at: number, length: number): void {
    if (this.#closing) throw new FileError(Errno.IO, 'The storage is closed');
    this.#saveSoon();
    const blocks = this.#changed.get(path) ?? new Set();
    this.#changed.set(path, blocks);
    const end = at + length;
    for (let block = Math.floor(at / BLOCK_SIZE); block * BLOCK_SIZE < end; block++) {
      blocks.add(block);
    }
  }

  /** Saves at the end of the turn, or after the save that is under way, with all changes until then. */
  #saveSoon(): void {
    if (this.#isSaveDue) return;
    this.#isSaveDue = true;
    queueMicrotask(() => {
      this.#save('relaxed').catch((error: unknown) => {
        console.error('[web-mhkv] Changes were not saved. The next write tries again.', error);
      });
    });
  }

  /** Nothing runs once the save that is under way has ended, so this does not wait for it. */
  readonly #saveBeforeLeaving = (): void => {
    this.#saveNow('relaxed').catch(() => {});
  };

  #save(durability: IDBTransactionDurability): Promise<void> {
    const save = this.#lastSave.then(() => this.#saveNow(durability));
    this.#lastSave = save.catch(() => {});
    return save;
  }

  async #saveNow(durability: IDBTransactionDurability): Promise<void> {
    this.#isSaveDue = false;
    // A flush or `close` that came first has saved them.
    if (this.#changed.size === 0 && durability !== 'strict') return;
    const changed: ChangedBlocks = this.#changed;
    this.#changed = new Map();
    try {
      await this.#database.save(changed, this.system, durability);
    } catch (error) {
      for (const [path, blocks] of changed) {
        this.#changed.set(path, new Set([...blocks, ...(this.#changed.get(path) ?? [])]));
      }
      throw error;
    }
  }
}
