import type { ValueCoding } from './coding.js';
import { Key, type KeyTarget, type MMKVKey, type PlainKey } from './keys.js';

/**
 * A key for values with a coding, stored as JSON when `target` is a name, or in the type of `target`
 * when it is a plain key.
 *
 * ```ts
 * const epoch = { encode: (date: Date) => date.getTime(), decode: (ms: number) => new Date(ms) };
 * createValueKey('openedAt', epoch);              // As JSON
 * createValueKey(Key.double('openedAt'), epoch);  // As a double
 * ```
 *
 * It lets whoever uses a key choose where it is stored, which suits a function that makes keys, such
 * as one for the schemas of a library. `Key.coded` differs in that a name alone stores a string as it
 * is.
 */
export function createValueKey<T, Stored>(
  target: KeyTarget<Stored>,
  options: ValueCoding<T, Stored> & { readonly default: T },
): MMKVKey<T, true, true>;
export function createValueKey<T, Stored>(
  target: KeyTarget<Stored>,
  options: ValueCoding<T, Stored>,
): MMKVKey<T, false, true>;
export function createValueKey(
  target: string | PlainKey<any>,
  options: ValueCoding<any, any> & { readonly default?: unknown },
): MMKVKey<any, any, true> {
  return typeof target === 'string' ? Key.json(target, options) : Key.coded(target, options);
}
