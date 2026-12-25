import { Key, type KeyTarget, type MMKVKey, type PlainKey } from 'mhkv-core';
import type * as z from 'zod/v4/core';
import { zodCoding } from './coding.js';

export { zodCoding } from './coding.js';
export {
  zodFields,
  type ZodFieldKeys,
  type ZodFieldsOptions,
  type ZodFieldStorage,
} from './fields.js';

/**
 * A key whose values a Zod schema checks, both as they are read and before they are written.
 *
 * The schema's input is what the store holds: as JSON when `target` is a name, or in the type of
 * `target` when it is a plain key, such as `Key.string('theme')`. A codec in the schema runs both
 * ways, and a one-way `transform` makes every write throw.
 */
export function zodKey<S extends z.$ZodType>(
  target: KeyTarget<z.input<S>>,
  schema: S,
  options: { readonly default: z.output<S> },
): MMKVKey<z.output<S>, true, true>;
export function zodKey<S extends z.$ZodType>(
  target: KeyTarget<z.input<S>>,
  schema: S,
): MMKVKey<z.output<S>, false, true>;
export function zodKey(
  target: string | PlainKey<any>,
  schema: z.$ZodType,
  options?: { readonly default: unknown },
): MMKVKey<any, any, true> {
  const coding = { ...options, ...zodCoding(schema) };
  return typeof target === 'string' ? Key.json(target, coding) : Key.coded(target, coding);
}
