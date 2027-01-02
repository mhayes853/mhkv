import type { RawLogMessage } from 'mhkv-core/raw';
import { readChangeBatch } from './change-batch.js';
import type { Memory } from './memory.js';

type Callback = (...parameters: never[]) => void;

/**
 * The functions of JavaScript that the module calls. The module knows each by the number it was
 * given as a context.
 */
export class Callbacks {
  readonly #memory: Memory;
  readonly #functions = new Map<number, Callback>();
  #lastContext = 0;

  constructor(memory: Memory) {
    this.#memory = memory;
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
    change: (context: number, batch: number) =>
      this.#call(context, readChangeBatch(this.#memory, batch)),
    locked: (context: number) => this.#call(context),
    log: (
      context: number,
      level: number,
      text: number,
      file: number,
      functionName: number,
      line: number,
    ) => {
      const memory = this.#memory;
      this.#call(context, {
        level,
        text: memory.terminatedText(text),
        file: memory.terminatedText(file),
        functionName: memory.terminatedText(functionName),
        line,
      } satisfies RawLogMessage);
    },
    integrity_failure: (context: number, id: number, kind: number) =>
      this.#call(context, this.#memory.terminatedText(id), kind),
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
}
