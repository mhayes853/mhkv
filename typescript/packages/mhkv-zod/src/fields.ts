import {
  createFieldsKey,
  type AnyFieldsKeyOptions,
  type FieldKeys,
  type FieldSchemaAdapter,
  type FieldsOptions,
  type MMKVFieldsKey,
  type SpreadableAsIs,
} from 'mhkv-schema';
import * as z from 'zod/v4/core';
import { zodCoding } from './coding.js';
import { describe } from './describe.js';
import type { ZodShape } from './shape.js';

export type ZodFieldsOptions<S extends z.$ZodObject> = FieldsOptions<ZodShape<S>>;

const adapterFor = (root: z.$ZodType): FieldSchemaAdapter<z.$ZodType> => ({
  describe,
  // Cloned from the root, so that a field of a `zod` object throws a `z.ZodError` as the object does.
  object(shape) {
    const def: z.$ZodObjectDef = { type: 'object', shape };
    return z.util.clone(root, def as typeof root._zod.def);
  },
  coding: zodCoding,
});

/**
 * A key for an object that is stored with a key for each of its fields, which a Zod schema names and
 * checks.
 *
 * ```ts
 * const settings = zodFields('settings', z.object({ fontSize: z.number(), sync: z.object({ on: z.boolean() }) }));
 * store.set(settings, { fontSize: 14, sync: { on: true } }); // settings.fontSize, settings.sync.on
 * store.get(settings.fields.sync.on);
 * ```
 *
 * Strings, numbers, booleans, `bigint`s and bytes are stored in the store's own types, and anything
 * else as JSON. An object with none of its keys in the store is missing.
 */
export function zodFields<S extends z.$ZodObject>(
  prefix: string,
  schema: S & SpreadableAsIs<ZodShape<S>>,
  options: ZodFieldsOptions<S> & { readonly default: z.output<S> },
): MMKVFieldsKey<z.output<S>, true, FieldKeys<ZodShape<S>>>;
export function zodFields<S extends z.$ZodObject>(
  prefix: string,
  schema: S & SpreadableAsIs<ZodShape<S>>,
  options?: ZodFieldsOptions<S>,
): MMKVFieldsKey<z.output<S>, false, FieldKeys<ZodShape<S>>>;
export function zodFields(
  prefix: string,
  schema: z.$ZodObject,
  options?: AnyFieldsKeyOptions,
): MMKVFieldsKey<any, any, any> {
  return createFieldsKey(prefix, schema, adapterFor(schema), options);
}
