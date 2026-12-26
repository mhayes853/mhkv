import { Schema } from 'effect';
import {
  createFieldsKey,
  type FieldKeys,
  type FieldSchemaAdapter,
  type FieldsKeyOptions,
  type FieldStorage,
  type MMKVFieldsKey,
  type ObjectShape,
} from 'mhkv-schema';
import { describe } from './describe.js';
import type { KeySchema } from './keys.js';
import type { SchemaShape } from './shape.js';

type ShapeOf<S extends KeySchema> = SchemaShape<S, S['Encoded'], S['Type']>;

export interface SchemaFieldsOptions<S extends KeySchema> extends FieldsKeyOptions {
  readonly storage?: FieldStorage<ShapeOf<S>>;
}

/** Turns away a schema that is not that of an object with known fields. */
type Spreadable<S extends KeySchema> = ShapeOf<S> extends ObjectShape<unknown> ? unknown : never;

const adapter: FieldSchemaAdapter<KeySchema> = {
  describe,
  object: (fields) => Schema.Struct(fields) as unknown as KeySchema,
  coding: (schema) => ({
    encode: Schema.encodeUnknownSync(schema),
    decode: Schema.decodeUnknownSync(schema),
  }),
};

/**
 * A key for an object that is stored with a key for each of its fields, which an Effect schema names,
 * decodes and encodes.
 *
 * ```ts
 * class Settings extends Schema.Class<Settings>('Settings')({
 *   fontSize: Schema.Number,
 *   sync: Schema.Struct({ on: Schema.Boolean }),
 * }) {}
 * const settings = schemaFields('settings', Settings); // settings.fontSize, settings.sync.on
 * yield* preferences.set(settings.fields.sync.on, true);
 * ```
 *
 * Strings, numbers, booleans, `bigint`s and bytes are stored in the store's own types, a type such as
 * `Schema.Date` as the string JSON has for it, and anything else as JSON. An object with none of its
 * keys in the store is missing.
 */
export function schemaFields<S extends KeySchema>(
  prefix: string,
  schema: S & Spreadable<S>,
  options: SchemaFieldsOptions<S> & { readonly default: S['Type'] },
): MMKVFieldsKey<S['Type'], true, FieldKeys<ShapeOf<S>>>;
export function schemaFields<S extends KeySchema>(
  prefix: string,
  schema: S & Spreadable<S>,
  options?: SchemaFieldsOptions<S>,
): MMKVFieldsKey<S['Type'], false, FieldKeys<ShapeOf<S>>>;
export function schemaFields(
  prefix: string,
  schema: KeySchema,
  options?: FieldsKeyOptions & { readonly default?: unknown; readonly storage?: unknown },
): MMKVFieldsKey<any, any, any> {
  return createFieldsKey(prefix, schema, adapter, options);
}
