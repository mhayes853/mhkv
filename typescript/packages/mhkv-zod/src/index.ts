import { Key, type KeyTarget, type MMKVKey, type PlainKey, type ValueCoding } from 'mhkv-core';
import * as z from 'zod/v4/core';

interface SchemaMethods {
  encode(value: unknown): unknown;
  decode(stored: unknown): unknown;
}

/** Stores a schema's output as its input. Works with the schemas of `zod` and of `zod/mini`. */
export function zodCoding<S extends z.$ZodType>(schema: S): ValueCoding<z.output<S>, z.input<S>> {
  // The methods of a `zod` schema throw a `z.ZodError`, and the functions of the core that it shares
  // with `zod/mini`, whose schemas have no such methods, throw a `z.core.$ZodError`.
  const methods = 'encode' in schema ? (schema as unknown as SchemaMethods) : undefined;
  return {
    encode: (value) =>
      methods ? (methods.encode(value) as z.input<S>) : z.encode(schema, value),
    decode: (stored) =>
      methods ? (methods.decode(stored) as z.output<S>) : z.decode(schema, stored),
  };
}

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
