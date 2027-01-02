import type { Exports } from './exports.js';
import type { Memory } from './memory.js';

type Allocator = Pick<Exports, 'malloc' | 'free'>;

const CAPACITY = 64 * 1024;
const ALIGNMENT = 8;

/**
 * Memory for the arguments and results of one call. A call can be made while another runs, from a
 * change listener for example, so what each takes lies after what the others took.
 */
export class Scratch {
  readonly #memory: Memory;
  readonly #allocator: Allocator;
  readonly #end: number;
  #next: number;
  /** What did not fit, and was allocated on its own. */
  readonly #large: number[] = [];

  constructor(memory: Memory, allocator: Allocator) {
    this.#memory = memory;
    this.#allocator = allocator;
    this.#next = this.#malloc(CAPACITY);
    this.#end = this.#next + CAPACITY;
  }

  /** Runs `body`, and frees what it allocated. */
  scope<T>(body: () => T): T {
    const next = this.#next;
    const large = this.#large.length;
    try {
      return body();
    } finally {
      this.#next = next;
      while (this.#large.length > large) this.#allocator.free(this.#large.pop()!);
    }
  }

  allocate(size: number): number {
    const rounded = Math.ceil(size / ALIGNMENT) * ALIGNMENT;
    if (this.#next + rounded > this.#end) {
      const pointer = this.#malloc(size);
      this.#large.push(pointer);
      return pointer;
    }
    const pointer = this.#next;
    this.#next += rounded;
    return pointer;
  }

  /** Copies in a string and a NUL. */
  text(text: string): number {
    // UTF-8 takes three bytes at most for each unit of UTF-16.
    const capacity = text.length * 3;
    const pointer = this.allocate(capacity + 1);
    const size = this.#memory.writeText(text, pointer, capacity);
    this.#memory.bytes[pointer + size] = 0;
    return pointer;
  }

  bytes(bytes: Uint8Array): number {
    const pointer = this.allocate(bytes.length);
    this.#memory.bytes.set(bytes, pointer);
    return pointer;
  }

  words(words: readonly number[]): number {
    return this.bytes(new Uint8Array(Uint32Array.from(words).buffer));
  }

  #malloc(size: number): number {
    const pointer = this.#allocator.malloc(size);
    if (pointer === 0) throw new RangeError('Out of memory');
    return pointer;
  }
}
