/** The contents of a file. Every call is synchronous, because the store's calls are. */
export interface StoredFile {
  readonly size: number;
  /** Returns the number of bytes read, which is fewer than `into` holds at the end of the file. */
  read(into: Uint8Array, at: number): number;
  write(bytes: Uint8Array, at: number): void;
  resize(size: number): void;
}

/** Somewhere to keep files. It knows nothing of directories, which are only a part of a path. */
export interface Volume {
  /** The files by path, which has no leading slash. */
  readonly files: ReadonlyMap<string, StoredFile>;
  /** Creates an empty file at a path that has none. */
  create(path: string): StoredFile;
  /** Takes a file out of `files`. It can still be read and written where it is open. */
  remove(path: string): void;
}
