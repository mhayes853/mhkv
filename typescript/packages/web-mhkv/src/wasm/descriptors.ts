import { type Directory, type Entry, FileType, MemoryFile } from '../files/entries.js';
import { Errno, FileError } from '../files/file-error.js';

/** The root is the one directory a module is given, under the first number WASI looks at. */
export const ROOT = 3;
export const ROOT_PATH = '/';

/** Where messages go. It passes them on a line at a time, as consoles print. */
export class Output {
  readonly type = FileType.CHARACTER_DEVICE;
  readonly #print: (line: string) => void;
  #rest = '';

  constructor(print: (line: string) => void) {
    this.#print = print;
  }

  write(text: string): void {
    const lines = (this.#rest + text).split('\n');
    this.#rest = lines.pop()!;
    lines.forEach(this.#print);
  }
}

export class OpenDirectory {
  readonly type = FileType.DIRECTORY;
  readonly entry: Directory;
  readonly path: string;
  /** What was in it when it was last listed from the start. */
  listing: readonly [name: string, Entry][] = [];

  constructor(entry: Directory, path: string) {
    this.entry = entry;
    this.path = path;
  }
}

/** What a number that WASI calls a descriptor stands for. A file needs nothing beside itself. */
type Descriptor = Output | OpenDirectory | MemoryFile;

/** What a module has open. */
export class Descriptors {
  readonly #open: Map<number, Descriptor>;

  constructor(root: Entry) {
    this.#open = new Map<number, Descriptor>([
      [1, new Output((line) => console.log(line))],
      [2, new Output((line) => console.error(line))],
    ]);
    this.add(root, ROOT_PATH);
  }

  /** What is open under a number, which has to be one of `types`. */
  get<Types extends (new (...from: never[]) => Descriptor)[]>(
    number: number,
    ...types: Types
  ): InstanceType<Types[number]> {
    const found = this.#open.get(number);
    if (types.some((type) => found instanceof type)) return found as InstanceType<Types[number]>;
    throw new FileError(Errno.BADF);
  }

  add(entry: Entry, path: string): number {
    let number = ROOT;
    while (this.#open.has(number)) number++;
    this.#open.set(number, entry instanceof MemoryFile ? entry : new OpenDirectory(entry, path));
    return number;
  }

  close(number: number): void {
    if (!this.#open.delete(number)) throw new FileError(Errno.BADF);
  }
}
