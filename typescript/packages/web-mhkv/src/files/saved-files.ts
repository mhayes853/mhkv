import { FileChanges } from './file-changes.js';
import { FileDatabase } from './file-database.js';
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
  #changes = new Map<string, FileChanges>();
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
    this.system = new FileSystem(contents, (path) => this.#changesOf(path));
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

  #changesOf(path: string): FileChanges {
    if (this.#closing) throw new FileError(Errno.IO, 'The storage is closed');
    this.#saveSoon();
    const changes = this.#changes.get(path) ?? new FileChanges();
    this.#changes.set(path, changes);
    return changes;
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
    if (this.#changes.size === 0 && durability !== 'strict') return;
    const changes = this.#changes;
    this.#changes = new Map();
    try {
      await this.#database.save(changes, this.system, durability);
    } catch (error) {
      for (const [path, newer] of this.#changes) changes.get(path)?.merge(newer);
      this.#changes = new Map([...this.#changes, ...changes]);
      throw error;
    }
  }
}
