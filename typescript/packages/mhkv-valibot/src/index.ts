import { Key, type KeyTarget, type MMKVKey, type PlainKey, type SchemaEncode } from 'mhkv-core';
import * as v from 'valibot';

export {
  valibotFields,
  type ObjectSchema,
  type ValibotFieldEncode,
  type ValibotFieldKeys,
  type ValibotFieldsOptions,
  type ValibotFieldStorage,
} from './fields.js';

type Schema = v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>;

export type ValibotKeyOptions<S extends Schema> = SchemaEncode<v.InferInput<S>, v.InferOutput<S>>;

type OptionsArgument<Options> = {} extends Options ? [options?: Options] : [options: Options];

/**
 * A key whose values a Valibot schema checks, both as they are read and before they are written.
 *
 * The schema's input is what the store holds: as JSON when `target` is a name, or in the type of
 * `target` when it is a plain key, such as `Key.string('theme')`.
 *
 * Valibot schemas only run one way, so `encode` turns an output back into an input. The types
 * require it when an output is not a valid input. They cannot tell that a transform between values
 * of one type, such as `n => n * 100`, needs one as well.
 */
export function valibotKey<S extends Schema>(
  target: KeyTarget<v.InferInput<S>>,
  schema: S,
  options: ValibotKeyOptions<S> & { readonly default: v.InferOutput<S> },
): MMKVKey<v.InferOutput<S>, true, true>;
export function valibotKey<S extends Schema>(
  target: KeyTarget<v.InferInput<S>>,
  schema: S,
  ...options: OptionsArgument<ValibotKeyOptions<S>>
): MMKVKey<v.InferOutput<S>, false, true>;
export function valibotKey(
  target: string | PlainKey<any>,
  schema: Schema,
  options: { readonly encode?: (value: unknown) => unknown; readonly default?: unknown } = {},
): MMKVKey<any, any, true> {
  const parse = v.parser(schema);
  const encode = options.encode ?? ((value: unknown) => value);

  if (typeof target === 'string') {
    return Key.coded(target, {
      default: options.default,
      encode(value: unknown) {
        const json = JSON.stringify(encode(value));
        if (json === undefined) throw new TypeError('The value cannot be serialized as JSON');
        // Checks what a read would, since JSON does not hold every number.
        parse(JSON.parse(json));
        return json;
      },
      decode: (json) => parse(JSON.parse(json)),
    });
  }
  return Key.coded(target, {
    default: options.default,
    encode(value: unknown) {
      const stored = encode(value);
      parse(stored);
      return stored;
    },
    decode: parse,
  });
}
