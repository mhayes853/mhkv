// The part of WASI preview 1 that mhkv.wasm imports, over a `FileSystem`. The names and layouts are
// those of https://github.com/WebAssembly/WASI/blob/main/legacy/preview1/docs.md.

import { Directory, MemoryFile } from '../files/entries.js';
import { Errno, errnoOf, FileError } from '../files/file-error.js';
import type { FileSystem } from '../files/file-system.js';
import type { Memory } from './memory.js';

const FileType = { CHARACTER_DEVICE: 2, DIRECTORY: 3, REGULAR_FILE: 4 } as const;
const OpenFlag = { CREATE: 1, DIRECTORY: 2, EXCLUSIVE: 4, TRUNCATE: 8 } as const;
const CLOCK_REALTIME = 0;
const ALL_RIGHTS = 0xffff_ffff_ffff_ffffn;
const DIRECTORY_ENTRY_SIZE = 24;
/** The most that `crypto.getRandomValues` fills at once. */
const RANDOM_LIMIT = 65_536;

/** The root is the one directory a module is given, under the first number WASI looks at. */
const ROOT = 3;
const ROOT_PATH = '/';

type Entry = Directory | MemoryFile;
type Listing = readonly (readonly [name: string, Entry])[];

/** Where messages go. */
interface Output {
  readonly kind: 'output';
  readonly write: (text: string) => void;
}
interface OpenFile {
  readonly kind: 'file';
  readonly entry: MemoryFile;
}
interface OpenDirectory {
  readonly kind: 'directory';
  readonly entry: Directory;
  readonly path: string;
  listing: Listing;
}
type Descriptor = Output | OpenFile | OpenDirectory;

const typeOf = (entry: Entry): number =>
  entry instanceof Directory ? FileType.DIRECTORY : FileType.REGULAR_FILE;

/** Passes on what is written a line at a time, as consoles print. */
function byLine(print: (line: string) => void): (text: string) => void {
  let rest = '';
  return (text) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop()!;
    lines.forEach(print);
  };
}

const opened = (entry: Entry, path: string): OpenFile | OpenDirectory =>
  entry instanceof Directory
    ? { kind: 'directory', entry, path, listing: [] }
    : { kind: 'file', entry };

/** What a module imports as `wasi_snapshot_preview1`, whose memory exists only once it is made. */
export function createWASI(files: FileSystem, getMemory: () => Memory): WebAssembly.ModuleImports {
  const descriptors = new Map<number, Descriptor>([
    [1, { kind: 'output', write: byLine((line) => console.log(line)) }],
    [2, { kind: 'output', write: byLine((line) => console.error(line)) }],
    [ROOT, opened(files.find(ROOT_PATH), ROOT_PATH)],
  ]);

  function descriptor(number: number): Descriptor {
    const found = descriptors.get(number);
    if (!found) throw new FileError(Errno.BADF);
    return found;
  }

  function descriptorOf<K extends Descriptor['kind']>(number: number, kind: K) {
    const found = descriptor(number);
    if (found.kind !== kind) throw new FileError(Errno.BADF);
    return found as Extract<Descriptor, { kind: K }>;
  }

  function add(added: Descriptor): number {
    let number = ROOT + 1;
    while (descriptors.has(number)) number++;
    descriptors.set(number, added);
    return number;
  }

  /** The path that a call names relative to a directory. */
  function pathAt(directory: number, pointer: number, size: number): string {
    return `${descriptorOf(directory, 'directory').path}/${getMemory().text(pointer, size)}`;
  }

  /** The buffers of a call that reads or writes several at once. */
  function buffers(pointer: number, count: number): Uint8Array[] {
    const { view } = getMemory();
    return Array.from({ length: count }, (_, index) => {
      const start = view.getUint32(pointer + index * 8, true);
      return getMemory().slice(start, view.getUint32(pointer + index * 8 + 4, true));
    });
  }

  /** Runs `transfer` on each buffer until one is not used up, and returns the bytes it moved. */
  function transferAll(
    [pointer, count]: readonly [number, number],
    transfer: (buffer: Uint8Array, offset: number) => number,
  ): number {
    let total = 0;
    for (const buffer of buffers(pointer, count)) {
      const size = transfer(buffer, total);
      total += size;
      if (size < buffer.length) break;
    }
    return total;
  }

  function writeStatus(entry: Entry, pointer: number): void {
    getMemory().slice(pointer, 64).fill(0);
    const { view } = getMemory();
    view.setBigUint64(pointer + 8, entry.inode, true);
    view.setUint8(pointer + 16, typeOf(entry));
    view.setBigUint64(pointer + 24, 1n, true);
    view.setBigUint64(pointer + 32, BigInt(entry.size), true);
  }

  const calls = {
    // The module has no arguments, and an empty environment.
    environ_sizes_get(countPointer: number, sizePointer: number) {
      getMemory().view.setUint32(countPointer, 0, true);
      getMemory().view.setUint32(sizePointer, 0, true);
    },
    environ_get() {},

    clock_time_get(clock: number, _precision: bigint, pointer: number) {
      const milliseconds = clock === CLOCK_REALTIME ? Date.now() : performance.now();
      const nanoseconds = BigInt(Math.round(milliseconds * 1000)) * 1000n;
      getMemory().view.setBigUint64(pointer, nanoseconds, true);
    },
    random_get(pointer: number, size: number) {
      const end = pointer + size;
      for (let at = pointer; at < end; at += RANDOM_LIMIT) {
        crypto.getRandomValues(getMemory().slice(at, Math.min(RANDOM_LIMIT, end - at)));
      }
    },
    poll_oneoff() {
      throw new FileError(Errno.NOTSUP);
    },
    proc_exit(code: number) {
      throw new Error(`mhkv.wasm stopped with code ${code}`);
    },

    fd_close(number: number) {
      descriptor(number);
      descriptors.delete(number);
    },
    fd_fdstat_get(number: number, pointer: number) {
      const open = descriptor(number);
      const type = open.kind === 'output' ? FileType.CHARACTER_DEVICE : typeOf(open.entry);
      getMemory().slice(pointer, 24).fill(0);
      const { view } = getMemory();
      view.setUint8(pointer, type);
      view.setBigUint64(pointer + 8, ALL_RIGHTS, true);
      view.setBigUint64(pointer + 16, ALL_RIGHTS, true);
    },
    fd_filestat_get(number: number, pointer: number) {
      const open = descriptor(number);
      if (open.kind === 'output') throw new FileError(Errno.BADF);
      writeStatus(open.entry, pointer);
    },
    fd_filestat_set_size(number: number, size: bigint) {
      descriptorOf(number, 'file').entry.resize(Number(size));
    },
    fd_pread(number: number, list: number, count: number, offset: bigint, pointer: number) {
      const { entry } = descriptorOf(number, 'file');
      const read = transferAll([list, count], (buffer, done) =>
        entry.read(buffer, Number(offset) + done),
      );
      getMemory().view.setUint32(pointer, read, true);
    },
    fd_pwrite(number: number, list: number, count: number, offset: bigint, pointer: number) {
      const { entry } = descriptorOf(number, 'file');
      const written = transferAll([list, count], (buffer, done) => {
        entry.write(buffer, Number(offset) + done);
        return buffer.length;
      });
      getMemory().view.setUint32(pointer, written, true);
    },
    fd_sync(number: number) {
      // The files are in memory. What saves them says when they are on disk.
      descriptorOf(number, 'file');
    },
    // A store reads and writes at positions it gives, so just messages are written without one.
    fd_write(number: number, list: number, count: number, pointer: number) {
      const { write } = descriptorOf(number, 'output');
      const written = transferAll([list, count], (buffer) => {
        write(getMemory().text(buffer.byteOffset, buffer.length));
        return buffer.length;
      });
      getMemory().view.setUint32(pointer, written, true);
    },
    fd_seek() {
      throw new FileError(Errno.NOTSUP);
    },

    fd_prestat_get(number: number, pointer: number) {
      if (number !== ROOT) throw new FileError(Errno.BADF);
      getMemory().view.setUint32(pointer, 0, true);
      getMemory().view.setUint32(pointer + 4, ROOT_PATH.length, true);
    },
    fd_prestat_dir_name(_number: number, pointer: number, size: number) {
      getMemory().writeText(ROOT_PATH, pointer, size);
    },
    fd_readdir(number: number, buffer: number, size: number, cookie: bigint, pointer: number) {
      const directory = descriptorOf(number, 'directory');
      // One listing serves every call until the next that starts over.
      if (cookie === 0n) directory.listing = files.list(directory.path);
      const remaining = directory.listing.slice(Number(cookie));
      const listing = encodeEntries(remaining, Number(cookie)).subarray(0, size);
      getMemory().slice(buffer, size).set(listing);
      getMemory().view.setUint32(pointer, listing.length, true);
    },

    path_open(
      directory: number,
      _lookupFlags: number,
      pathPointer: number,
      pathSize: number,
      flags: number,
      _rights: bigint,
      _inheritingRights: bigint,
      _descriptorFlags: number,
      pointer: number,
    ) {
      const path = pathAt(directory, pathPointer, pathSize);
      const entry = files.open(path, {
        create: (flags & OpenFlag.CREATE) !== 0,
        exclusive: (flags & OpenFlag.EXCLUSIVE) !== 0,
        truncate: (flags & OpenFlag.TRUNCATE) !== 0,
      });
      if (flags & OpenFlag.DIRECTORY && !(entry instanceof Directory)) {
        throw new FileError(Errno.NOTDIR);
      }
      getMemory().view.setUint32(pointer, add(opened(entry, path)), true);
    },
    path_filestat_get(
      directory: number,
      _flags: number,
      pathPointer: number,
      pathSize: number,
      pointer: number,
    ) {
      writeStatus(files.find(pathAt(directory, pathPointer, pathSize)), pointer);
    },
    path_create_directory(directory: number, pathPointer: number, pathSize: number) {
      files.createDirectory(pathAt(directory, pathPointer, pathSize));
    },
    path_unlink_file(directory: number, pathPointer: number, pathSize: number) {
      files.remove(pathAt(directory, pathPointer, pathSize));
    },
    path_readlink(directory: number, pathPointer: number, pathSize: number) {
      files.find(pathAt(directory, pathPointer, pathSize));
      // It exists, and is not a link.
      throw new FileError(Errno.INVAL);
    },
    path_link() {
      throw new FileError(Errno.NOTSUP);
    },
    path_rename() {
      throw new FileError(Errno.NOTSUP);
    },
  };

  return {
    ...Object.fromEntries(
      Object.entries(calls).map(([name, call]) => [name, reportingErrno(call as Call)]),
    ),
    proc_exit: calls.proc_exit,
  };
}

type Call = (...parameters: never[]) => void;

/** Makes a call return the number of the error it throws, as WASI's calls do. */
function reportingErrno(call: Call): (...parameters: never[]) => Errno {
  return (...parameters) => {
    try {
      call(...parameters);
      return Errno.SUCCESS;
    } catch (error) {
      return errnoOf(error);
    }
  };
}

/** Lays out a directory's entries, the first of which has the number `first` in its listing. */
function encodeEntries(listing: Listing, first: number): Uint8Array {
  const names = listing.map(([name]) => new TextEncoder().encode(name));
  const size = names.reduce((total, name) => total + DIRECTORY_ENTRY_SIZE + name.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  listing.forEach(([, entry], index) => {
    const name = names[index]!;
    view.setBigUint64(at, BigInt(first + index + 1), true);
    view.setBigUint64(at + 8, entry.inode, true);
    view.setUint32(at + 16, name.length, true);
    view.setUint8(at + 20, typeOf(entry));
    bytes.set(name, at + DIRECTORY_ENTRY_SIZE);
    at += DIRECTORY_ENTRY_SIZE + name.length;
  });
  return bytes;
}
