import { FileChanges } from './file-changes.js';
import { FileDatabase } from './file-database.js';
import { Errno, FileError } from './file-error.js';
import { MemoryFile } from './memory-volume.js';
import { lockStorage } from './storage-lock.js';
import type { StoredFile, Volume } from './volume.js';

/** A file in memory that tells of its changes. */
class ChangingFile implements StoredFile {
  readonly #contents: MemoryFile;
  readonly #changes: () => FileChanges;

  constructor(contents: MemoryFile, changes: () => FileChanges) {
    this.#contents = contents;
    this.#changes = changes;
  }

  get size(): number {
    return this.#contents.size;
  }

  read(into: Uint8Array, at: number): number {
    return this.#contents.read(into, at);
  }

  write(bytes: Uint8Array, at: number): void {
    this.#changes().addWrite(at, bytes.length);
    this.#contents.write(bytes, at);
  }

  resize(size: number): void {
    const changes = this.#changes();
    if (size < this.size) changes.addShrink(size);
    this.#contents.resize(size);
  }
}

/**
 * Files that last. They are in memory, and saved to IndexedDB at the end of a turn that changes them.
 * A save has everything that was written until it began, so what is saved is always something that the
 * stores had.
 */
export class IndexedDBVolume implements Volume {
  readonly files = new Map<string, StoredFile>();
  readonly #database: FileDatabase;
  readonly #unlock: () => void;
  #changes = new Map<string, FileChanges>();
  #isSaveDue = false;
  /** Ends when the last save does, whether or not it succeeded. */
  #lastSave: Promise<void> = Promise.resolve();
  #closing: Promise<void> | undefined;

  private constructor(
    database: FileDatabase,
    files: ReadonlyMap<string, MemoryFile>,
    unlock: () => void,
  ) {
    this.#database = database;
    this.#unlock = unlock;
    for (const [path, contents] of files) this.#add(path, contents);
    globalThis.addEventListener?.('pagehide', this.#saveBeforeLeaving);
  }

  static async open(storage: string): Promise<IndexedDBVolume> {
    const unlock = await lockStorage(storage);
    let database: FileDatabase | undefined;
    try {
      database = await FileDatabase.open(storage);
      return new IndexedDBVolume(database, await database.read(), unlock);
    } catch (error) {
      database?.close();
      unlock();
      throw error;
    }
  }

  create(path: string): StoredFile {
    this.#changesOf(path);
    return this.#add(path, new MemoryFile());
  }

  remove(path: string): void {
    this.#changesOf(path).addShrink(0);
    this.files.delete(path);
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
      this.files.clear();
      this.#database.close();
      this.#unlock();
    });
    return this.#closing;
  }

  #add(path: string, contents: MemoryFile): StoredFile {
    const file: StoredFile = new ChangingFile(contents, () =>
      // One that was removed is still written while it is open, but not saved.
      this.files.get(path) === file ? this.#changesOf(path) : new FileChanges(),
    );
    this.files.set(path, file);
    return file;
  }

  #changesOf(path: string): FileChanges {
    if (this.#closing) throw new FileError(Errno.IO, 'The storage is closed');
    this.#saveSoon();
    const changes = this.#changes.get(path) ?? new FileChanges();
    this.#changes.set(path, changes);
    return changes;
  }

  #mergeChanges(path: string, unsaved: FileChanges): void {
    const newer = this.#changes.get(path);
    if (newer) newer.merge(unsaved);
    else this.#changes.set(path, unsaved);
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
      await this.#database.save(changes, this.files, durability);
    } catch (error) {
      for (const [path, change] of changes) this.#mergeChanges(path, change);
      throw error;
    }
  }
}
