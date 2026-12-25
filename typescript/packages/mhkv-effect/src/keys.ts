import { Schema } from 'effect';
import { Key, type KeyTarget, type MMKVKey, type PlainKey } from 'mhkv-core';

/** A schema that needs no services, since a key reads and writes on its own. */
export type KeySchema = Schema.ConstraintCodec<unknown, unknown, never, never>;

/**
 * A key whose values an Effect schema decodes and encodes.
 *
 * With a name as its `target` it stores JSON, in the form `Schema.toCodecJson` derives, so a `Date`,
 * a `Map` or a class needs nothing more. With a plain key, such as `Key.string('theme')`, it stores
 * the schema's encoded form in that key's type.
 *
 * It is a key like any other, and does not need Effect to be read, such as by `useMMKVKey`. The
 * schema has to decode and encode synchronously.
 */
export function schemaKey<S extends KeySchema>(
  target: string | KeyTarget<S['Encoded']>,
  schema: S,
  options: { readonly default: S['Type'] },
): MMKVKey<S['Type'], true, true>;
export function schemaKey<S extends KeySchema>(
  target: string | KeyTarget<S['Encoded']>,
  schema: S,
): MMKVKey<S['Type'], false, true>;
export function schemaKey(
  target: string | PlainKey<any>,
  schema: KeySchema,
  options?: { readonly default: unknown },
): MMKVKey<any, any, true> {
  const stored: KeySchema = typeof target === 'string' ? Schema.toCodecJson(schema) : schema;
  const coding = {
    ...options,
    encode: Schema.encodeUnknownSync(stored),
    decode: Schema.decodeUnknownSync(stored),
  };
  return typeof target === 'string' ? Key.json(target, coding) : Key.coded(target, coding);
}
