const encoder = new TextEncoder();
// A string that starts with U+FEFF keeps it.
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** The memory of a module, whose views stop working each time it grows. */
export class Memory {
  readonly #memory: WebAssembly.Memory;
  #bytes: Uint8Array<ArrayBuffer>;
  #view: DataView;

  constructor(memory: WebAssembly.Memory) {
    this.#memory = memory;
    this.#bytes = new Uint8Array(memory.buffer);
    this.#view = new DataView(memory.buffer);
  }

  get bytes(): Uint8Array<ArrayBuffer> {
    this.#refresh();
    return this.#bytes;
  }

  get view(): DataView {
    this.#refresh();
    return this.#view;
  }

  slice(pointer: number, size: number): Uint8Array<ArrayBuffer> {
    return this.bytes.subarray(pointer, pointer + size);
  }

  text(pointer: number, size: number): string {
    return decoder.decode(this.slice(pointer, size));
  }

  /** A string that a NUL ends. */
  terminatedText(pointer: number): string {
    return this.text(pointer, this.bytes.indexOf(0, pointer) - pointer);
  }

  /** Writes as much of `text` as fits in `capacity` bytes, and returns the size of that. */
  writeText(text: string, pointer: number, capacity: number): number {
    return encoder.encodeInto(text, this.slice(pointer, capacity)).written;
  }

  #refresh(): void {
    const { buffer } = this.#memory;
    if (this.#bytes.buffer === buffer) return;
    this.#bytes = new Uint8Array(buffer);
    this.#view = new DataView(buffer);
  }
}
