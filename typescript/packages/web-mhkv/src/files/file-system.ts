import { Directory, type Entry, MemoryFile } from './entries.js';
import { Errno, FileError } from './file-error.js';

export interface OpenOptions {
  readonly create: boolean;
  /** Fail if there is something already. */
  readonly exclusive: boolean;
  readonly truncate: boolean;
}

/** Is told which bytes of a file are about to change, and throws if files cannot change. */
export type WillChange = (path: string, at: number, length: number) => void;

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
 * The files and directories that a store sees, which are in memory. It tells of each change to
 * them, but for those in `/tmp`, where temporary stores go.
 *
 * It has no links and does not rename, which only backing up a store asks for.
 */
export class FileSystem {
  // By path, without a leading slash.
  readonly #entries = new Map<string, Entry>([
    [ROOT, new Directory()],
    [TEMPORARY, new Directory()],
  ]);
  readonly #willChange: WillChange;

  /** Starts with files of these contents, and with the directories that they are in. */
  constructor(
    contents: Iterable<[path: string, Uint8Array]> = [],
    willChange: WillChange = () => {},
  ) {
    this.#willChange = (path, at, length) => {
      if (!path.startsWith(`${TEMPORARY}/`)) willChange(path, at, length);
    };
    for (const [path, bytes] of contents) {
      let directory = parentOf(path);
      for (; !this.#entries.has(directory); directory = parentOf(directory)) {
        this.#entries.set(directory, new Directory());
      }
      this.#add(path, bytes);
    }
  }

  find(path: string): Entry {
    const entry = this.#entries.get(normalize(path));
    if (!entry) throw new FileError(Errno.NOENT);
    return entry;
  }

  fileAt(path: string): MemoryFile | undefined {
    const entry = this.#entries.get(normalize(path));
    return entry instanceof MemoryFile ? entry : undefined;
  }

  /** What is in a directory, by name. */
  list(path: string): [name: string, Entry][] {
    const directory = normalize(path);
    return [...this.#entries]
      .filter(([child]) => child !== ROOT && parentOf(child) === directory)
      .map(([child, entry]) => [child.slice(child.lastIndexOf('/') + 1), entry]);
  }

  open(path: string, { create, exclusive, truncate }: OpenOptions): Entry {
    const name = normalize(path);
    const existing = this.#entries.get(name);
    if (!existing) {
      if (!create) throw new FileError(Errno.NOENT);
      this.#requireParent(name);
      this.#willChange(name, 0, 0);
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
    const entry = this.find(name);
    if (entry instanceof Directory) throw new FileError(Errno.ISDIR);
    this.#willChange(name, 0, entry.size);
    this.#entries.delete(name);
  }

  /** Takes away everything, with not even a directory left to create a file in. */
  clear(): void {
    this.#entries.clear();
  }

  #add(name: string, contents: Uint8Array): MemoryFile {
    const file: MemoryFile = new MemoryFile(contents, (at, length) => {
      // One that was removed can still be open, and is written, but its path may have another.
      if (this.#entries.get(name) === file) this.#willChange(name, at, length);
    });
    this.#entries.set(name, file);
    return file;
  }

  #requireParent(name: string): void {
    if (!(this.find(parentOf(name)) instanceof Directory)) throw new FileError(Errno.NOTDIR);
  }
}
