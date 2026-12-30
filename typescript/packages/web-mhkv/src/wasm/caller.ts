import type { MHKVRaw } from 'mhkv-core/raw';
import type { Call, Exports } from './exports.js';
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

/** Makes the function of the raw layer that has the name of one of the module. */
export type Binding<A extends unknown[], T> = (name: Name) => (...values: A) => T;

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
  readonly returning = <A extends unknown[], T>(
    parameters: Parameters<A>,
    convert: Result<T>,
  ): Binding<A, T> => this.#binding(parameters, (call) => convert(call()));

  /** A function that returns whether it wrote a value through an `out_` parameter. */
  readonly finding = <A extends unknown[], T>(
    parameters: Parameters<A>,
    reader: Reader<T>,
  ): Binding<A, T | undefined> =>
    this.#binding(parameters, (call) => {
      const out = this.scratch.allocate(REPORT_SIZE);
      return call(out) ? reader(this.memory.view, out) : undefined;
    });

  /** A function that returns a status, and writes a value through an `out_` parameter. */
  readonly reporting = <A extends unknown[], Field extends string, T>(
    parameters: Parameters<A>,
    field: Field,
    reader: Reader<T>,
  ): Binding<A, { readonly status: number } & { readonly [Key in Field]: T }> =>
    this.#binding(parameters, (call) => {
      const out = this.scratch.allocate(REPORT_SIZE);
      // Nothing is written unless there is something to report.
      this.memory.slice(out, REPORT_SIZE).fill(0);
      const status = Number(call(out));
      const reported = { [field]: reader(this.memory.view, out) } as { [Key in Field]: T };
      return { status, ...reported };
    });

  /**
   * A function that copies a value of no fixed size into a buffer, as "Buffers" in `mhkv.h`
   * describes. `terminator` is the room it needs after the value.
   */
  readonly copying = <A extends unknown[], T>(
    parameters: Parameters<A>,
    terminator: 0 | 1,
    convert: (pointer: number, size: number) => T,
  ): Binding<A, T | undefined> =>
    this.#binding(parameters, (call) => {
      const report = this.scratch.allocate(REPORT_SIZE);
      const attempt = (capacity: number) =>
        this.scratch.scope(() => {
          const buffer = this.scratch.allocate(capacity);
          const found = call(buffer, capacity, report, report + 4);
          const size = this.memory.view.getUint32(report, true);
          if (found === 0) return { value: undefined };
          if (size + terminator > capacity) return { needed: size + terminator };
          return { value: convert(buffer, size) };
        });
      let outcome = attempt(FIRST_CAPACITY);
      while (outcome.needed !== undefined) outcome = attempt(outcome.needed);
      return outcome.value;
    });

  /** Gives `body` what calls the function with the converted values, and what it adds to them. */
  #binding<A extends unknown[], T>(
    parameters: Parameters<A>,
    body: (call: Call) => T,
  ): Binding<A, T> {
    return (name) =>
      (...values) =>
        this.scratch.scope(() => {
          const converted: (number | bigint)[] = [];
          // A loop, as every call comes through here and `flatMap` is slower.
          for (let index = 0; index < parameters.length; index++) {
            converted.push(...parameters[index]!(values[index], this.scratch));
          }
          return body((...rest) => this.exports[name](...converted, ...rest));
        });
  }
}
