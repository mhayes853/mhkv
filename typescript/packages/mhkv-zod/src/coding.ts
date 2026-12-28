import type { ValueCoding } from 'mhkv-core';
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
