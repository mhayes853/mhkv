import type { StoredFile, Volume } from './volume.js';

export class MemoryFile implements StoredFile {
  #size: number;
  // Has room to spare, so that a file that grows a little at a time is not copied each time.
  #buffer: Uint8Array;

  constructor(contents: Uint8Array = new Uint8Array()) {
    this.#buffer = contents;
    this.#size = contents.length;
  }

  get size(): number {
    return this.#size;
  }

  read(into: Uint8Array, at: number): number {
    const bytes = this.#buffer.subarray(at, Math.min(at + into.length, this.#size));
    into.set(bytes);
    return bytes.length;
  }

  write(bytes: Uint8Array, at: number): void {
    if (at + bytes.length > this.#size) this.resize(at + bytes.length);
    this.#buffer.set(bytes, at);
  }

  resize(size: number): void {
    if (size > this.#buffer.length) {
      const larger = new Uint8Array(Math.max(size, this.#buffer.length * 2));
      larger.set(this.#buffer.subarray(0, this.#size));
      this.#buffer = larger;
    } else if (size < this.#size) {
      // What a file grows by later reads as zeros.
      this.#buffer.fill(0, size, this.#size);
    }
    this.#size = size;
  }
}

/** Files that are gone once the page or worker is. */
export class MemoryVolume implements Volume {
  readonly files = new Map<string, StoredFile>();

  create(path: string): StoredFile {
    const file = new MemoryFile();
    this.files.set(path, file);
    return file;
  }

  remove(path: string): void {
    this.files.delete(path);
  }
}
