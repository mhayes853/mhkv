// The part of WASI preview 1 that mhkv.wasm imports, over a `FileSystem`. The names and layouts are
// those of https://github.com/WebAssembly/WASI/blob/main/legacy/preview1/docs.md.

import { Errno, errnoOf, FileError } from '../files/file-error.js';
import type { DirectoryEntry, FileStatus, FileSystem } from '../files/file-system.js';
import type { StoredFile } from '../files/volume.js';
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

type Descriptor =
  | { readonly kind: 'output'; readonly write: (text: string) => void }
  | { readonly kind: 'file'; readonly file: StoredFile; readonly path: string }
  | { readonly kind: 'directory'; readonly path: string; entries: readonly DirectoryEntry[] };

const FILE_TYPES: Record<Descriptor['kind'], number> = {
  output: FileType.CHARACTER_DEVICE,
  file: FileType.REGULAR_FILE,
  directory: FileType.DIRECTORY,
};

/** Passes on what is written a line at a time, as consoles print. */
function byLine(print: (line: string) => void): (text: string) => void {
  let rest = '';
  return (text) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop()!;
    lines.forEach(print);
  };
}

/** What a module imports as `wasi_snapshot_preview1`, whose memory exists only once it is made. */
export function createWASI(files: FileSystem, getMemory: () => Memory): WebAssembly.ModuleImports {
  const descriptors = new Map<number, Descriptor>([
    [1, { kind: 'output', write: byLine((line) => console.log(line)) }],
    [2, { kind: 'output', write: byLine((line) => console.error(line)) }],
    [ROOT, { kind: 'directory', path: ROOT_PATH, entries: [] }],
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

  function writeStatus(status: FileStatus, type: number, pointer: number): void {
    getMemory().slice(pointer, 64).fill(0);
    const { view } = getMemory();
    view.setBigUint64(pointer + 8, status.inode, true);
    view.setUint8(pointer + 16, type);
    view.setBigUint64(pointer + 24, 1n, true);
    view.setBigUint64(pointer + 32, BigInt(status.size), true);
  }

  const typeOf = (status: FileStatus): number =>
    status.isDirectory ? FileType.DIRECTORY : FileType.REGULAR_FILE;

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
      const type = FILE_TYPES[descriptor(number).kind];
      getMemory().slice(pointer, 24).fill(0);
      const { view } = getMemory();
      view.setUint8(pointer, type);
      view.setBigUint64(pointer + 8, ALL_RIGHTS, true);
      view.setBigUint64(pointer + 16, ALL_RIGHTS, true);
    },
    fd_filestat_get(number: number, pointer: number) {
      const open = descriptor(number);
      if (open.kind === 'output') throw new FileError(Errno.BADF);
      const status = files.status(open.path);
      writeStatus(status, typeOf(status), pointer);
    },
    fd_filestat_set_size(number: number, size: bigint) {
      descriptorOf(number, 'file').file.resize(Number(size));
    },
    fd_pread(number: number, list: number, count: number, offset: bigint, pointer: number) {
      const { file } = descriptorOf(number, 'file');
      const read = transferAll([list, count], (buffer, done) =>
        file.read(buffer, Number(offset) + done),
      );
      getMemory().view.setUint32(pointer, read, true);
    },
    fd_pwrite(number: number, list: number, count: number, offset: bigint, pointer: number) {
      const { file } = descriptorOf(number, 'file');
      const written = transferAll([list, count], (buffer, done) => {
        file.write(buffer, Number(offset) + done);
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
      if (cookie === 0n) directory.entries = files.entries(directory.path);
      const remaining = directory.entries.slice(Number(cookie));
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
      const isDirectory = files.isDirectory(path);
      if (flags & OpenFlag.DIRECTORY && !isDirectory) {
        files.status(path); // Throws if there is nothing there.
        throw new FileError(Errno.NOTDIR);
      }
      const opened: Descriptor = isDirectory
        ? { kind: 'directory', path, entries: [] }
        : {
            kind: 'file',
            path,
            file: files.open(path, {
              create: (flags & OpenFlag.CREATE) !== 0,
              exclusive: (flags & OpenFlag.EXCLUSIVE) !== 0,
              truncate: (flags & OpenFlag.TRUNCATE) !== 0,
            }),
          };
      getMemory().view.setUint32(pointer, add(opened), true);
    },
    path_filestat_get(
      directory: number,
      _flags: number,
      pathPointer: number,
      pathSize: number,
      pointer: number,
    ) {
      const status = files.status(pathAt(directory, pathPointer, pathSize));
      writeStatus(status, typeOf(status), pointer);
    },
    path_create_directory(directory: number, pathPointer: number, pathSize: number) {
      files.createDirectory(pathAt(directory, pathPointer, pathSize));
    },
    path_unlink_file(directory: number, pathPointer: number, pathSize: number) {
      files.remove(pathAt(directory, pathPointer, pathSize));
    },
    path_readlink(directory: number, pathPointer: number, pathSize: number) {
      files.status(pathAt(directory, pathPointer, pathSize));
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
function encodeEntries(entries: readonly DirectoryEntry[], first: number): Uint8Array {
  const names = entries.map((entry) => new TextEncoder().encode(entry.name));
  const size = names.reduce((total, name) => total + DIRECTORY_ENTRY_SIZE + name.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  entries.forEach((entry, index) => {
    const name = names[index]!;
    view.setBigUint64(at, BigInt(first + index + 1), true);
    view.setBigUint64(at + 8, entry.inode, true);
    view.setUint32(at + 16, name.length, true);
    view.setUint8(at + 20, entry.isDirectory ? FileType.DIRECTORY : FileType.REGULAR_FILE);
    bytes.set(name, at + DIRECTORY_ENTRY_SIZE);
    at += DIRECTORY_ENTRY_SIZE + name.length;
  });
  return bytes;
}
