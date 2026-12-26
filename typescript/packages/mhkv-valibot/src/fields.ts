import {
  createFieldsKey,
  type FieldKeys,
  type FieldSchemaAdapter,
  type FieldsKeyOptions,
  type FieldStorage,
  type IsStorable,
  type MMKVFieldsKey,
  type ObjectShape,
} from 'mhkv-schema';
import * as v from 'valibot';
import { describe } from './describe.js';
import {
  encodeAt,
  encodeOutput,
  type AnyFieldEncode,
  type NeedsEncode,
  type ValibotFieldEncode,
} from './encode.js';
import type { ObjectSchema, OptionsArgument, Schema } from './schema.js';
import type { ValibotShape } from './shape.js';

type ShapeOf<S extends ObjectSchema> = ValibotShape<S, v.InferInput<S>, v.InferOutput<S>>;

type EncodeOption<Shape> =
  NeedsEncode<Shape> extends true
    ? { readonly encode: ValibotFieldEncode<Shape> }
    : { readonly encode?: ValibotFieldEncode<Shape> };

export type ValibotFieldsOptions<S extends ObjectSchema> = FieldsKeyOptions & {
  readonly storage?: FieldStorage<ShapeOf<S>>;
} & EncodeOption<ShapeOf<S>>;

/** Turns away an object with a field that cannot be stored, or with a transform of its own. */
type Spreadable<S extends ObjectSchema> =
  ShapeOf<S> extends ObjectShape<unknown>
    ? IsStorable<ShapeOf<S>> extends true
      ? unknown
      : never
    : never;

const adapterFor = (encode: AnyFieldEncode | undefined): FieldSchemaAdapter<Schema> => ({
  describe,
  object: (fields) => v.object(fields),
  coding: (schema, path) => ({
    // What this gives is not checked here, since the key decodes it before it stores it.
    encode: (value) => encodeOutput(schema, value, encodeAt(encode, path)),
    decode: v.parser(schema),
  }),
});

/**
 * A key for an object that is stored with a key for each of its fields, which a Valibot schema names
 * and checks.
 *
 * ```ts
 * const settings = valibotFields('settings', v.object({ fontSize: v.number(), sync: v.object({ on: v.boolean() }) }));
 * store.set(settings, { fontSize: 14, sync: { on: true } }); // settings.fontSize, settings.sync.on
 * store.get(settings.fields.sync.on);
 * ```
 *
 * Strings, numbers, booleans, `bigint`s and bytes are stored in the store's own types, and anything
 * else as JSON. An object with none of its keys in the store is missing.
 *
 * Valibot schemas only run one way, so `encode` has a function for each field with a transform, that
 * turns its output back into its input. The types require it when an output is not a valid input.
 */
export function valibotFields<S extends ObjectSchema>(
  prefix: string,
  schema: S & Spreadable<S>,
  options: ValibotFieldsOptions<S> & { readonly default: v.InferOutput<S> },
): MMKVFieldsKey<v.InferOutput<S>, true, FieldKeys<ShapeOf<S>>>;
export function valibotFields<S extends ObjectSchema>(
  prefix: string,
  schema: S & Spreadable<S>,
  ...options: OptionsArgument<ValibotFieldsOptions<S>>
): MMKVFieldsKey<v.InferOutput<S>, false, FieldKeys<ShapeOf<S>>>;
export function valibotFields(
  prefix: string,
  schema: Schema,
  options: FieldsKeyOptions & {
    readonly default?: unknown;
    readonly storage?: unknown;
    readonly encode?: unknown;
  } = {},
): MMKVFieldsKey<any, any, any> {
  const encode = options.encode as AnyFieldEncode | undefined;
  return createFieldsKey(prefix, schema, adapterFor(encode), options);
}
