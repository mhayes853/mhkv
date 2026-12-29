import type { MHKVRaw } from 'mhkv-core/raw';
import type { Exports } from './exports.js';
import type { Memory } from './memory.js';
import type { Parameter } from './parameters.js';
import type { Scratch } from './scratch.js';

type Name = keyof MHKVRaw;
type Parameters<A extends unknown[]> = { readonly [Index in keyof A]: Parameter<A[Index]> };

/** Reads a value of a fixed size from where the module wrote it. */
export type Reader<T> = (view: DataView, pointer: number) => T;

export const read = {
  bool: (view, pointer) => view.getUint8(pointer) !== 0,
  int32: (view, pointer) => view.getInt32(pointer, true),
  uint32: (view, pointer) => view.getUint32(pointer, true),
  int64: (view, pointer) => view.getBigInt64(pointer, true),
  uint64: (view, pointer) => view.getBigUint64(pointer, true),
  float: (view, pointer) => view.getFloat32(pointer, true),
  double: (view, pointer) => view.getFloat64(pointer, true),
} satisfies Record<string, Reader<unknown>>;

/** Turns what a function of the module returns into what the raw layer does. */
export type Result<T> = (value: number | bigint | void) => T;

export const result = {
  nothing: () => undefined,
  bool: (value) => value !== 0,
  int32: (value) => Number(value),
  // WebAssembly returns every integer as a signed one.
  uint32: (value) => Number(value) >>> 0,
  uint64: (value) => BigInt.asUintN(64, value as bigint),
} satisfies Record<string, Result<unknown>>;

/** The most that is read before the size of a value is known. */
const FIRST_CAPACITY = 1024;
/** The size and count that a read reports through `out_` parameters. */
const REPORT_SIZE = 8;

/** Makes functions of the raw layer out of those of the module that have the same shape. */
export class Caller {
  readonly exports: Exports;
  readonly memory: Memory;
  readonly scratch: Scratch;

  constructor(exports: Exports, memory: Memory, scratch: Scratch) {
    this.exports = exports;
    this.memory = memory;
    this.scratch = scratch;
  }

  /** A function that returns a value. */
  returning<A extends unknown[], T>(
    name: Name,
    parameters: Parameters<A>,
    convert: Result<T>,
  ): (...values: A) => T {
    return (...values) =>
      this.scratch.scope(() =>
        convert(this.exports[name](...this.#convert(parameters, values))),
      );
  }

  /** A function that returns whether it wrote a value through an `out_` parameter. */
  finding<A extends unknown[], T>(
    name: Name,
    parameters: Parameters<A>,
    reader: Reader<T>,
  ): (...values: A) => T | undefined {
    return (...values) =>
      this.scratch.scope(() => {
        const converted = this.#convert(parameters, values);
        const out = this.scratch.allocate(REPORT_SIZE);
        const found = this.exports[name](...converted, out);
        return found ? reader(this.memory.view, out) : undefined;
      });
  }

  /** A function that returns a status, and writes a value through an `out_` parameter. */
  reporting<A extends unknown[], Field extends string, T>(
    name: Name,
    parameters: Parameters<A>,
    field: Field,
    reader: Reader<T>,
  ): (...values: A) => { readonly status: number } & { readonly [Key in Field]: T } {
    return (...values) =>
      this.scratch.scope(() => {
        const converted = this.#convert(parameters, values);
        const out = this.scratch.allocate(REPORT_SIZE);
        // Nothing is written unless there is something to report.
        this.memory.slice(out, REPORT_SIZE).fill(0);
        const status = Number(this.exports[name](...converted, out));
        const reported = { [field]: reader(this.memory.view, out) } as { [Key in Field]: T };
        return { status, ...reported };
      });
  }

  /**
   * A function that copies a value of no fixed size into a buffer, as "Buffers" in `mhkv.h`
   * describes. `terminator` is the room it needs after the value. One that returns nothing always
   * has a value.
   */
  copying<A extends unknown[], T>(
    name: Name,
    parameters: Parameters<A>,
    terminator: 0 | 1,
    convert: (pointer: number, size: number, count: number) => T,
  ): (...values: A) => T | undefined {
    return (...values) =>
      this.scratch.scope(() => {
        const converted = this.#convert(parameters, values);
        const report = this.scratch.allocate(REPORT_SIZE);
        const attempt = (capacity: number) =>
          this.scratch.scope(() => {
            const buffer = this.scratch.allocate(capacity);
            const found = this.exports[name](...converted, buffer, capacity, report, report + 4);
            const size = this.memory.view.getUint32(report, true);
            const count = this.memory.view.getUint32(report + 4, true);
            if (found === 0) return { value: undefined };
            if (size + terminator > capacity) return { needed: size + terminator };
            return { value: convert(buffer, size, count) };
          });
        let outcome = attempt(FIRST_CAPACITY);
        while (outcome.needed !== undefined) outcome = attempt(outcome.needed);
        return outcome.value;
      });
  }

  #convert<A extends unknown[]>(parameters: Parameters<A>, values: A): (number | bigint)[] {
    return parameters.flatMap((convert, index) => convert(values[index], this.scratch));
  }
}
