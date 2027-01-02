/** What WASI calls the types of what can be open. */
export const FileType = { CHARACTER_DEVICE: 2, DIRECTORY: 3, REGULAR_FILE: 4 } as const;

let lastInode = 0n;

abstract class Inode {
  /** Tells an entry from every other one, whatever path it is reached by. */
  readonly inode = ++lastInode;
}

export class Directory extends Inode {
  readonly type = FileType.DIRECTORY;
  readonly size = 0;
}

/** The contents of a file, which can be used where it is open after it was removed. */
export class MemoryFile extends Inode {
  readonly type = FileType.REGULAR_FILE;
  readonly #willChange: (at: number, length: number) => void;
  #size: number;
  // Has room to spare, so that a file that grows a little at a time is not copied each time.
  #buffer: Uint8Array;

  /** `willChange` is called before each change with the bytes it affects, and throws to prevent it. */
  constructor(contents: Uint8Array, willChange: (at: number, length: number) => void) {
    super();
    this.#buffer = contents;
    this.#size = contents.length;
    this.#willChange = willChange;
  }

  get size(): number {
    return this.#size;
  }

  /** Returns the number of bytes read, which is fewer than `into` holds at the end of the file. */
  read(into: Uint8Array, at: number): number {
    const bytes = this.#buffer.subarray(at, Math.min(at + into.length, this.#size));
    into.set(bytes);
    return bytes.length;
  }

  write(bytes: Uint8Array, at: number): void {
    this.#willChange(at, bytes.length);
    if (at + bytes.length > this.#size) this.#setSize(at + bytes.length);
    this.#buffer.set(bytes, at);
  }

  resize(size: number): void {
    // What is cut off is zeros if the file grows again.
    this.#willChange(size, Math.max(this.#size - size, 0));
    this.#setSize(size);
  }

  #setSize(size: number): void {
    if (size > this.#buffer.length) {
      const larger = new Uint8Array(Math.max(size, this.#buffer.length * 2));
      larger.set(this.#buffer.subarray(0, this.#size));
      this.#buffer = larger;
    } else if (size < this.#size) {
      this.#buffer.fill(0, size, this.#size);
    }
    this.#size = size;
  }
}

/** What a path leads to. */
export type Entry = Directory | MemoryFile;
