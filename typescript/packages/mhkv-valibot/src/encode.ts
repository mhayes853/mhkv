import type { ObjectShape, ValueShape } from 'mhkv-schema';
import { describe } from './describe.js';
import type { Schema } from './schema.js';

/** Whether a field's output is not a valid input, or that of any field of an object. */
export type NeedsEncode<Shape> =
  Shape extends ObjectShape<infer Fields>
    ? true extends { [K in keyof Fields]: NeedsEncode<Fields[K]> }[keyof Fields]
      ? true
      : false
    : Shape extends ValueShape<infer Input, infer Output>
      ? [Output] extends [Input]
        ? false
        : true
      : never;

/** A missing value is never encoded, nor is `null` when that is how the field is missing. */
type Encodable<Input, Output> = Exclude<Output, undefined | Extract<Input, null>>;

/**
 * Turns the output of a field's schema back into its input. It is required for each field whose
 * output is not a valid input.
 */
export type ValibotFieldEncode<Shape> =
  Shape extends ObjectShape<infer Fields>
    ? {
        readonly [K in keyof Fields as NeedsEncode<Fields[K]> extends true
          ? K
          : never]: ValibotFieldEncode<Fields[K]>;
      } & {
        readonly [K in keyof Fields as NeedsEncode<Fields[K]> extends true
          ? never
          : K]?: ValibotFieldEncode<Fields[K]>;
      }
    : Shape extends ValueShape<infer Input, infer Output>
      ? (value: Encodable<Input, Output>) => Input
      : never;

/** A `ValibotFieldEncode`, once the types of its shape have been checked. */
export type AnyFieldEncode = AnyObjectEncode | ((value: unknown) => unknown);
type AnyObjectEncode = { readonly [field: string]: AnyFieldEncode | undefined };

/** The part of `encode` for the object at `path`. */
export function encodeAt(
  encode: AnyFieldEncode | undefined,
  path: readonly string[],
): AnyFieldEncode | undefined {
  let found = encode;
  for (const name of path) found = typeof found === 'object' ? found[name] : undefined;
  return found;
}

/** Encodes an output of `schema`. A missing one, or one with no `encode`, is given back as it is. */
export function encodeOutput(
  schema: Schema,
  output: unknown,
  encode: AnyFieldEncode | undefined,
): unknown {
  const { acceptsNull, fields = {} } = describe(schema);
  const isMissing = output === undefined || (output === null && acceptsNull);
  if (encode === undefined || isMissing) return output;
  if (typeof encode === 'function') return encode(output);

  const object = output as Readonly<Record<string, unknown>>;
  const encoded = Object.entries(fields).map(([name, field]) => [
    name,
    encodeOutput(field, object[name], encode[name]),
  ]);
  return Object.fromEntries(encoded);
}
