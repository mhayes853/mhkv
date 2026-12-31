// The part of WASI preview 1 that mhkv.wasm imports, over a `FileSystem`. The names and layouts are
// those of https://github.com/WebAssembly/WASI/blob/main/legacy/preview1/docs.md.

import { Directory, type Entry, MemoryFile } from '../files/entries.js';
import { Errno, FileError } from '../files/file-error.js';
import type { FileSystem } from '../files/file-system.js';
import { Descriptors, OpenDirectory, Output, ROOT, ROOT_PATH } from './descriptors.js';
import type { Memory } from './memory.js';

const OpenFlag = { CREATE: 1, DIRECTORY: 2, EXCLUSIVE: 4, TRUNCATE: 8 } as const;
const CLOCK_REALTIME = 0;
const ALL_RIGHTS = 0xffff_ffff_ffff_ffffn;
const DIRECTORY_ENTRY_SIZE = 24;
/** The most that `crypto.getRandomValues` fills at once. */
const RANDOM_LIMIT = 65_536;

function unsupported(): never {
  throw new FileError(Errno.NOTSUP);
}

/** What the module with this memory imports as `wasi_snapshot_preview1`. */
export function createWASI(files: FileSystem, memory: Memory): WebAssembly.ModuleImports {
  const descriptors = new Descriptors(files.find(ROOT_PATH));

  /** The path that a call names relative to a directory. */
  function pathAt(directory: number, pointer: number, size: number): string {
    return `${descriptors.get(directory, OpenDirectory).path}/${memory.text(pointer, size)}`;
  }

  /** A call that is given a path and nothing else. */
  const atPath =
    (work: (path: string) => void) => (directory: number, pointer: number, size: number) =>
      work(pathAt(directory, pointer, size));

  function writeUint32(pointer: number, value: number): void {
    memory.view.setUint32(pointer, value, true);
  }

  /** Runs `transfer` on each buffer of a list until one is not used up. Writes the bytes it moved. */
  function transferAll(
    list: number,
    count: number,
    movedPointer: number,
    transfer: (buffer: Uint8Array, offset: number) => number,
  ): void {
    const { view } = memory;
    let moved = 0;
    for (let item = list; item < list + count * 8; item += 8) {
      const size = view.getUint32(item + 4, true);
      const transferred = transfer(memory.slice(view.getUint32(item, true), size), moved);
      moved += transferred;
      if (transferred < size) break;
    }
    writeUint32(movedPointer, moved);
  }

  function writeStatus(entry: Entry, pointer: number): void {
    memory.slice(pointer, 64).fill(0);
    const { view } = memory;
    view.setBigUint64(pointer + 8, entry.inode, true);
    view.setUint8(pointer + 16, entry.type);
    view.setBigUint64(pointer + 24, 1n, true);
    view.setBigUint64(pointer + 32, BigInt(entry.size), true);
  }

  const calls = {
    // The module has no arguments, and an empty environment.
    environ_sizes_get(countPointer: number, sizePointer: number) {
      writeUint32(countPointer, 0);
      writeUint32(sizePointer, 0);
    },
    environ_get() {},

    clock_time_get(clock: number, _precision: bigint, pointer: number) {
      const milliseconds = clock === CLOCK_REALTIME ? Date.now() : performance.now();
      const nanoseconds = BigInt(Math.round(milliseconds * 1000)) * 1000n;
      memory.view.setBigUint64(pointer, nanoseconds, true);
    },
    random_get(pointer: number, size: number) {
      const end = pointer + size;
      for (let at = pointer; at < end; at += RANDOM_LIMIT) {
        crypto.getRandomValues(memory.slice(at, Math.min(RANDOM_LIMIT, end - at)));
      }
    },

    fd_close: (number: number) => descriptors.close(number),
    fd_fdstat_get(number: number, pointer: number) {
      const open = descriptors.get(number, Output, OpenDirectory, MemoryFile);
      memory.slice(pointer, 24).fill(0);
      const { view } = memory;
      view.setUint8(pointer, open.type);
      view.setBigUint64(pointer + 8, ALL_RIGHTS, true);
      view.setBigUint64(pointer + 16, ALL_RIGHTS, true);
    },
    fd_filestat_get(number: number, pointer: number) {
      const open = descriptors.get(number, OpenDirectory, MemoryFile);
      writeStatus(open instanceof OpenDirectory ? open.entry : open, pointer);
    },
    fd_filestat_set_size(number: number, size: bigint) {
      descriptors.get(number, MemoryFile).resize(Number(size));
    },
    fd_pread(number: number, list: number, count: number, offset: bigint, pointer: number) {
      const file = descriptors.get(number, MemoryFile);
      transferAll(list, count, pointer, (buffer, done) =>
        file.read(buffer, Number(offset) + done),
      );
    },
    fd_pwrite(number: number, list: number, count: number, offset: bigint, pointer: number) {
      const file = descriptors.get(number, MemoryFile);
      transferAll(list, count, pointer, (buffer, done) => {
        file.write(buffer, Number(offset) + done);
        return buffer.length;
      });
    },
    fd_sync(number: number) {
      // The files are in memory. What saves them says when they are on disk.
      descriptors.get(number, MemoryFile);
    },
    // A store reads and writes at positions it gives, so just messages are written without one.
    fd_write(number: number, list: number, count: number, pointer: number) {
      const output = descriptors.get(number, Output);
      transferAll(list, count, pointer, (buffer) => {
        output.write(memory.text(buffer.byteOffset, buffer.length));
        return buffer.length;
      });
    },

    fd_prestat_get(number: number, pointer: number) {
      if (number !== ROOT) throw new FileError(Errno.BADF);
      writeUint32(pointer, 0);
      writeUint32(pointer + 4, ROOT_PATH.length);
    },
    fd_prestat_dir_name(_number: number, pointer: number, size: number) {
      memory.writeText(ROOT_PATH, pointer, size);
    },
    fd_readdir(number: number, buffer: number, size: number, cookie: bigint, pointer: number) {
      const directory = descriptors.get(number, OpenDirectory);
      // One listing serves every call until the next that starts over.
      if (cookie === 0n) directory.listing = files.list(directory.path);
      const remaining = directory.listing.slice(Number(cookie));
      const listing = encodeEntries(remaining, Number(cookie)).subarray(0, size);
      memory.slice(buffer, size).set(listing);
      writeUint32(pointer, listing.length);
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
      writeUint32(pointer, descriptors.add(entry, path));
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
    path_create_directory: atPath((path) => files.createDirectory(path)),
    path_unlink_file: atPath((path) => files.remove(path)),
    path_readlink: atPath((path) => {
      files.find(path);
      // It exists, and is not a link.
      throw new FileError(Errno.INVAL);
    }),

    poll_oneoff: unsupported,
    fd_seek: unsupported,
    path_link: unsupported,
    path_rename: unsupported,
  };

  return {
    ...Object.fromEntries(
      Object.entries(calls).map(([name, call]) => [name, reportingErrno(call as Call)]),
    ),
    proc_exit(code: number) {
      throw new Error(`mhkv.wasm stopped with code ${code}`);
    },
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
      return error instanceof FileError ? error.errno : Errno.IO;
    }
  };
}

/** Lays out a directory's entries, the first of which has the number `first` in its listing. */
function encodeEntries(listing: OpenDirectory['listing'], first: number): Uint8Array {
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
    view.setUint8(at + 20, entry.type);
    bytes.set(name, at + DIRECTORY_ENTRY_SIZE);
    at += DIRECTORY_ENTRY_SIZE + name.length;
  });
  return bytes;
}
