import type { HandleKind } from './handles.js';
import type { Scratch } from './scratch.js';

/** Turns an argument of the raw layer into those of the module, or throws if it is not a `T`. */
export type Parameter<T> = (value: T, scratch: Scratch) => readonly (number | bigint)[];

const UINT32_MAX = 0xffff_ffff;

function check(isValid: boolean, expected: string): asserts isValid {
  if (!isValid) throw new TypeError(`Expected ${expected}`);
}

function bigint64(name: string, wrap: (value: bigint) => bigint): Parameter<bigint> {
  return (value) => {
    check(typeof value === 'bigint', `bigint (${name})`);
    // WebAssembly keeps the low 64 bits of a larger one.
    if (wrap(value) !== value) throw new RangeError(`bigint overflows ${name}`);
    return [value];
  };
}

export const handle =
  <T extends object>(kind: HandleKind<T>): Parameter<T> =>
  (value) => [kind.pointer(value)];

/** A handle that the function destroys. */
export const endingHandle =
  <T extends object>(kind: HandleKind<T>): Parameter<T | null> =>
  (value) => [kind.take(value)];

/** Something that can be left out, in place of which the module is given `missing`. */
export const optional =
  <T>(parameter: Parameter<T>, ...missing: number[]): Parameter<T | null> =>
  (value, scratch) =>
    value === null || value === undefined ? missing : parameter(value, scratch);

export const bool: Parameter<boolean> = (value) => {
  check(typeof value === 'boolean', 'boolean');
  return [Number(value)];
};

/** A number, which WebAssembly converts to the type of the parameter. */
export const number: Parameter<number> = (value) => {
  check(typeof value === 'number', 'number');
  return [value];
};

export const int64 = bigint64('int64', (value) => BigInt.asIntN(64, value));
export const uint64 = bigint64('uint64', (value) => BigInt.asUintN(64, value));

/** A number of bytes. One that memory cannot hold is the largest that has a representation. */
export const size: Parameter<number> = (value) => {
  check(typeof value === 'number' && value >= 0, 'non-negative integer');
  return [Math.min(value, UINT32_MAX)];
};

export const text: Parameter<string> = (value, scratch) => {
  check(typeof value === 'string', 'a string');
  return [scratch.text(value)];
};

export const optionalText = optional(text, 0);

/** Bytes, as a pointer and a count. */
const bytes: Parameter<Uint8Array> = (value, scratch) => {
  check(value instanceof Uint8Array, 'Uint8Array or null');
  return [scratch.bytes(value), value.length];
};

export const optionalBytes = optional(bytes, 0, 0);

/** A packed list, as a pointer and a size. */
export const texts: Parameter<readonly string[]> = (value, scratch) => {
  check(
    Array.isArray(value) && value.every((item) => typeof item === 'string'),
    'an array of strings',
  );
  if (value.some((item) => item.includes('\0'))) {
    throw new TypeError('Packed string lists cannot contain U+0000');
  }
  return bytes(new TextEncoder().encode(value.map((item) => `${item}\0`).join('')), scratch);
};
