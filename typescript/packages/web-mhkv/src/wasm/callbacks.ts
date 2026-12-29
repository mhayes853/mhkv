import type { RawChangeBatch, RawLogMessage } from 'mhkv-core/raw';
import type { Memory } from './memory.js';

/** Where the fields of `mhkv_change_batch` are, for reading one and for making one. */
export const CHANGE_BATCH = {
  kind: 0,
  wholeStoreReason: 4,
  isExternal: 8,
  keys: 12,
  keyCount: 16,
  size: 20,
} as const;

type Callback = (...parameters: never[]) => void;

/**
 * The functions of JavaScript that the module calls. The module knows each by the number it was
 * given as a context.
 */
export class Callbacks {
  readonly #getMemory: () => Memory;
  readonly #functions = new Map<number, Callback>();
  #lastContext = 0;

  constructor(getMemory: () => Memory) {
    this.#getMemory = getMemory;
  }

  /** Keeps `callback` until the module releases its context, and returns the context. */
  add(callback: Callback): number {
    if (typeof callback !== 'function') throw new TypeError('Expected a callback function');
    const context = ++this.#lastContext;
    this.#functions.set(context, callback);
    return context;
  }

  release(context: number): void {
    this.#functions.delete(context);
  }

  /** What the module imports as `mhkv`, which swift/Wasm declares. */
  readonly imports: WebAssembly.ModuleImports = {
    change: (context: number, batch: number) => this.#call(context, this.#readBatch(batch)),
    locked: (context: number) => this.#call(context),
    log: (
      context: number,
      level: number,
      text: number,
      file: number,
      functionName: number,
      line: number,
    ) => {
      const memory = this.#getMemory();
      this.#call(context, {
        level,
        text: memory.terminatedText(text),
        file: memory.terminatedText(file),
        functionName: memory.terminatedText(functionName),
        line,
      } satisfies RawLogMessage);
    },
    integrity_failure: (context: number, id: number, kind: number) =>
      this.#call(context, this.#getMemory().terminatedText(id), kind),
    release: (context: number) => this.release(context),
  };

  #call(context: number, ...parameters: unknown[]): void {
    const callback = this.#functions.get(context) as ((...all: unknown[]) => void) | undefined;
    try {
      callback?.(...parameters);
    } catch {
      // An error must not unwind the module's own calls, which would leave its locks held. The Node
      // backend also drops the errors of listeners.
    }
  }

  #readBatch(pointer: number): RawChangeBatch {
    const memory = this.#getMemory();
    const { view } = memory;
    const keys = view.getUint32(pointer + CHANGE_BATCH.keys, true);
    const count = view.getUint32(pointer + CHANGE_BATCH.keyCount, true);
    return {
      kind: view.getUint32(pointer + CHANGE_BATCH.kind, true),
      wholeStoreReason: view.getInt32(pointer + CHANGE_BATCH.wholeStoreReason, true),
      isExternal: view.getUint8(pointer + CHANGE_BATCH.isExternal) !== 0,
      keys: Array.from({ length: count }, (_, index) =>
        memory.terminatedText(view.getUint32(keys + index * 4, true)),
      ),
    };
  }
}
