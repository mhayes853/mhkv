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

export const optionalText: Parameter<string | null> = (value, scratch) =>
  value === null || value === undefined ? [0] : text(value, scratch);

/** Bytes, as a pointer and a count. */
export const optionalBytes: Parameter<Uint8Array | null> = (value, scratch) => {
  if (value === null || value === undefined) return [0, 0];
  check(value instanceof Uint8Array, 'Uint8Array or null');
  return [scratch.bytes(value), value.length];
};

/** A packed list, as a pointer and a size. */
export const texts: Parameter<readonly string[]> = (value, scratch) => {
  check(
    Array.isArray(value) && value.every((item) => typeof item === 'string'),
    'an array of strings',
  );
  if (value.some((item) => item.includes('\0'))) {
    throw new TypeError('Packed string lists cannot contain U+0000');
  }
  return optionalBytes(new TextEncoder().encode(value.map((item) => `${item}\0`).join('')), scratch);
};
