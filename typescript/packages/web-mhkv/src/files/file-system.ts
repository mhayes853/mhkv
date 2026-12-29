import { Errno, FileError } from './file-error.js';
import { MemoryVolume } from './memory-volume.js';
import type { StoredFile, Volume } from './volume.js';

export interface FileStatus {
  readonly isDirectory: boolean;
  readonly size: number;
  /** Tells a file from every other one, whatever path it is reached by. */
  readonly inode: bigint;
}

export interface DirectoryEntry extends FileStatus {
  readonly name: string;
}

export interface OpenOptions {
  readonly create: boolean;
  /** Fail if there is a file already. */
  readonly exclusive: boolean;
  readonly truncate: boolean;
}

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
 * The files and directories that a store sees. `/tmp`, where temporary stores go, is only ever in
 * memory, and the rest is in the volume it is given.
 *
 * It has no links and does not rename, which only backing up a store asks for.
 */
export class FileSystem {
  readonly #volume: Volume;
  readonly #temporary = new MemoryVolume();
  // A directory only lasts until a reload if it is empty, as the volume just knows of files.
  readonly #directories = new Set(['', TEMPORARY]);
  readonly #inodes = new Map<string, bigint>();
  #lastInode = 0n;

  constructor(volume: Volume) {
    this.#volume = volume;
    for (const path of volume.files.keys()) {
      for (let directory = parentOf(path); directory !== ''; directory = parentOf(directory)) {
        this.#directories.add(directory);
      }
    }
  }

  status(path: string): FileStatus {
    const name = normalize(path);
    const file = this.#volumeOf(name).files.get(name);
    if (!file && !this.#directories.has(name)) throw new FileError(Errno.NOENT);
    return { isDirectory: !file, size: file?.size ?? 0, inode: this.#inodeOf(name) };
  }

  isDirectory(path: string): boolean {
    return this.#directories.has(normalize(path));
  }

  entries(path: string): DirectoryEntry[] {
    const directory = normalize(path);
    if (!this.#directories.has(directory)) throw new FileError(Errno.NOENT);
    const paths = [
      ...this.#directories,
      ...this.#volume.files.keys(),
      ...this.#temporary.files.keys(),
    ];
    return paths
      .filter((child) => child !== '' && parentOf(child) === directory)
      .map((child) => ({
        name: child.slice(child.lastIndexOf('/') + 1),
        ...this.status(child),
      }));
  }

  open(path: string, options: OpenOptions): StoredFile {
    const name = normalize(path);
    if (this.#directories.has(name)) throw new FileError(Errno.ISDIR);
    const file = this.#existingOrNew(name, options);
    if (options.truncate) file.resize(0);
    return file;
  }

  createDirectory(path: string): void {
    const name = normalize(path);
    if (this.#exists(name)) throw new FileError(Errno.EXIST);
    this.#requireDirectory(parentOf(name));
    this.#directories.add(name);
  }

  remove(path: string): void {
    const name = normalize(path);
    if (this.#directories.has(name)) throw new FileError(Errno.ISDIR);
    const volume = this.#volumeOf(name);
    if (!volume.files.has(name)) throw new FileError(Errno.NOENT);
    volume.remove(name);
    this.#inodes.delete(name);
  }

  #existingOrNew(name: string, { create, exclusive }: OpenOptions): StoredFile {
    const volume = this.#volumeOf(name);
    const existing = volume.files.get(name);
    if (existing && create && exclusive) throw new FileError(Errno.EXIST);
    if (existing) return existing;
    if (!create) throw new FileError(Errno.NOENT);
    this.#requireDirectory(parentOf(name));
    return volume.create(name);
  }

  #requireDirectory(name: string): void {
    if (this.#directories.has(name)) return;
    throw new FileError(this.#exists(name) ? Errno.NOTDIR : Errno.NOENT);
  }

  #exists(name: string): boolean {
    return this.#directories.has(name) || this.#volumeOf(name).files.has(name);
  }

  #volumeOf(name: string): Volume {
    return name.startsWith(`${TEMPORARY}/`) ? this.#temporary : this.#volume;
  }

  #inodeOf(name: string): bigint {
    const existing = this.#inodes.get(name);
    if (existing !== undefined) return existing;
    const inode = ++this.#lastInode;
    this.#inodes.set(name, inode);
    return inode;
  }
}
