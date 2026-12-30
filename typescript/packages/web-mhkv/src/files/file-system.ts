import { Directory, MemoryFile } from './entries.js';
import type { FileChanges } from './file-changes.js';
import { Errno, FileError } from './file-error.js';

export interface OpenOptions {
  readonly create: boolean;
  /** Fail if there is something already. */
  readonly exclusive: boolean;
  readonly truncate: boolean;
}

/** Where to note the changes of the file at a path. It throws if files cannot change. */
export type ChangesOf = (path: string) => FileChanges;

const ROOT = '';
const TEMPORARY = 'tmp';

/** The parts of a path, without those that are empty or lead nowhere. */
function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

/**
 * The files and directories that a store sees, which are in memory. The changes to them are noted, but
 * for those in `/tmp`, where temporary stores go.
 *
 * It has no links and does not rename, which only backing up a store asks for.
 */
export class FileSystem {
  // By path, without a leading slash.
  readonly #entries = new Map<string, Directory | MemoryFile>([
    [ROOT, new Directory()],
    [TEMPORARY, new Directory()],
  ]);
  readonly #changesOf: ChangesOf | undefined;

  /** Starts with files of these contents, and with the directories that they are in. */
  constructor(contents: Iterable<[path: string, Uint8Array]> = [], changesOf?: ChangesOf) {
    this.#changesOf = changesOf;
    for (const [path, bytes] of contents) {
      let directory = parentOf(path);
      for (; !this.#entries.has(directory); directory = parentOf(directory)) {
        this.#entries.set(directory, new Directory());
      }
      this.#add(path, bytes);
    }
  }

  find(path: string): Directory | MemoryFile {
    const entry = this.#entries.get(normalize(path));
    if (!entry) throw new FileError(Errno.NOENT);
    return entry;
  }

  fileAt(path: string): MemoryFile | undefined {
    const entry = this.#entries.get(normalize(path));
    return entry instanceof MemoryFile ? entry : undefined;
  }

  /** What is in a directory, by name. */
  list(path: string): [name: string, Directory | MemoryFile][] {
    const directory = normalize(path);
    return [...this.#entries]
      .filter(([child]) => child !== ROOT && parentOf(child) === directory)
      .map(([child, entry]) => [child.slice(child.lastIndexOf('/') + 1), entry]);
  }

  open(path: string, { create, exclusive, truncate }: OpenOptions): Directory | MemoryFile {
    const name = normalize(path);
    const existing = this.#entries.get(name);
    if (!existing) {
      if (!create) throw new FileError(Errno.NOENT);
      this.#requireParent(name);
      this.#noteChanges(name);
      return this.#add(name, new Uint8Array());
    }
    if (create && exclusive) throw new FileError(Errno.EXIST);
    if (truncate && existing instanceof MemoryFile) existing.resize(0);
    return existing;
  }

  createDirectory(path: string): void {
    const name = normalize(path);
    if (this.#entries.has(name)) throw new FileError(Errno.EXIST);
    this.#requireParent(name);
    this.#entries.set(name, new Directory());
  }

  remove(path: string): void {
    const name = normalize(path);
    if (this.find(name) instanceof Directory) throw new FileError(Errno.ISDIR);
    this.#noteChanges(name)?.addShrink(0);
    this.#entries.delete(name);
  }

  /** Takes away everything, with not even a directory left to create a file in. */
  clear(): void {
    this.#entries.clear();
  }

  #add(name: string, contents: Uint8Array): MemoryFile {
    const file: MemoryFile = new MemoryFile(contents, () =>
      // One that was removed can still be open, and is written, but its path may have another.
      this.#entries.get(name) === file ? this.#noteChanges(name) : undefined,
    );
    this.#entries.set(name, file);
    return file;
  }

  #noteChanges(name: string): FileChanges | undefined {
    return name.startsWith(`${TEMPORARY}/`) ? undefined : this.#changesOf?.(name);
  }

  #requireParent(name: string): void {
    if (!(this.find(parentOf(name)) instanceof Directory)) throw new FileError(Errno.NOTDIR);
  }
}
