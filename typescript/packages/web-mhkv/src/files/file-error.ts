/** The error numbers of WASI that the file system reports. */
export const Errno = {
  SUCCESS: 0,
  BADF: 8,
  EXIST: 20,
  INVAL: 28,
  IO: 29,
  ISDIR: 31,
  NOENT: 44,
  NOTDIR: 54,
  NOTSUP: 58,
} as const;
export type Errno = (typeof Errno)[keyof typeof Errno];

/** A failure that the module is told about by its number. */
export class FileError extends Error {
  readonly errno: Errno;

  constructor(errno: Errno) {
    super(`File error ${errno}`);
    this.errno = errno;
  }
}
