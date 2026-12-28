import { coding } from './coding.js';
import {
  validateStandardSchema,
  type SchemaInput,
  type SchemaOutput,
  type StandardSchemaV1,
} from './standard-schema.js';

type JsonCompatible<T> = unknown extends T
  ? T
  : T extends string | number | boolean | null | undefined
    ? T
    : T extends bigint | symbol | ((...args: never[]) => unknown)
      ? never
      : { [K in keyof T]: JsonCompatible<T[K]> };

/**
 * Whether JSON holds `T` as it is. It is `false` for a type that JSON loses, such as a `Date`, a
 * `Map`, or a `bigint`, at any depth.
 */
export type IsJson<T> = [T] extends [JsonCompatible<T>] ? true : false;

export interface JsonKeyOptions<T> {
  readonly default?: T;
  readonly reviver?: (key: string, value: unknown) => unknown;
  readonly replacer?: (key: string, value: unknown) => unknown;
  /** Turns a value into what `JSON.stringify` stores. Defaults to the value itself. */
  readonly encode?: (value: T) => unknown;
  /** Turns what `JSON.parse` gives into a value. Defaults to what it gives, unchecked. */
  readonly decode?: (json: unknown) => T;
}

/**
 * Turns a schema's output back into its input. It is required when an output is not a valid input,
 * since such a value could be stored and then never read.
 */
export type SchemaEncode<Input, Output> = [Output] extends [Input]
  ? { readonly encode?: (value: Output) => Input }
  : { readonly encode: (value: Output) => Input };

export interface SchemaJsonReadOptions<S extends StandardSchemaV1<any, any>> {
  readonly schema: S;
  readonly reviver?: (key: string, value: unknown) => unknown;
}

export type SchemaJsonKeyOptions<S extends StandardSchemaV1<any, any>> = SchemaJsonReadOptions<S> & {
  readonly default?: SchemaOutput<S>;
  readonly replacer?: (key: string, value: unknown) => unknown;
} & SchemaEncode<SchemaInput<S>, SchemaOutput<S>>;

/** The options of a JSON key once its overloads have been checked. */
export interface AnyJsonOptions<T> extends JsonKeyOptions<T> {
  readonly schema?: StandardSchemaV1<any, T>;
}

function parseJson<T>(raw: string, options: AnyJsonOptions<T> | undefined): T {
  const json: unknown = JSON.parse(raw, options?.reviver);
  if (options?.schema) return validateStandardSchema(options.schema, json);
  return options?.decode ? options.decode(json) : (json as T);
}

/** `JSON.stringify`, which throws for a value that JSON has nothing for, such as `undefined`. */
export function stringifyJson(value: unknown, replacer?: AnyJsonOptions<unknown>['replacer']): string {
  const raw = JSON.stringify(value, replacer);
  if (raw === undefined) {
    throw new TypeError('Value cannot be serialized as JSON (JSON.stringify returned undefined)');
  }
  return raw;
}

export function decodeJson<T>(key: string, raw: string, options?: AnyJsonOptions<T>): T {
  return coding(key, 'decode', () => parseJson(raw, options));
}

export function encodeJson<T>(key: string, value: T, options?: AnyJsonOptions<T>): string {
  return coding(key, 'encode', () => {
    const raw = stringifyJson(options?.encode ? options.encode(value) : value, options?.replacer);
    // Checks what a read would, so that nothing is stored that cannot be read.
    if (options?.schema || options?.decode) parseJson(raw, options);
    return raw;
  });
}
