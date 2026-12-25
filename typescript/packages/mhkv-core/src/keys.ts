import type { Expiry } from './expiry.js';

/** Zero-dependency structural subset of Standard Schema v1 (Zod, Valibot, ArkType, etc.). */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
  };
}

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[] };

/** The type a schema validates, which is what a store holds. */
export type SchemaInput<S extends StandardSchemaV1<any, any>> = NonNullable<
  S['~standard']['types']
>['input'];

/** The type a schema gives, which is what a key reads and writes. */
export type SchemaOutput<S extends StandardSchemaV1<any, any>> = NonNullable<
  S['~standard']['types']
>['output'];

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

export type KeyResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown };

export interface WriteOptions {
  readonly expiry?: Expiry;
}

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

/** How a value is turned into the type a plain key stores, and back. Either may throw. */
export interface ValueCoding<T, Stored> {
  readonly encode: (value: T) => Stored;
  readonly decode: (stored: Stored) => T;
}

/** Minimal store reader used internally by typed keys and change batches. */
export interface KeyValueReader {
  getBoolean(key: string): boolean | undefined;
  getInt32(key: string): number | undefined;
  getUint32(key: string): number | undefined;
  getInt64(key: string): bigint | undefined;
  getUint64(key: string): bigint | undefined;
  getFloat(key: string): number | undefined;
  getDouble(key: string): number | undefined;
  getString(key: string): string | undefined;
  getBytes(key: string): Uint8Array | undefined;
  getStrings(key: string): string[] | undefined;
}

interface KeyLocking {
  withExclusiveLock(body: () => void): { readonly locked: boolean };
}

/** What a key reads from: a store, since a key that is several keys reads them under one lock. */
export interface KeyReader extends KeyValueReader, KeyLocking {}

/** Minimal store writer used internally by typed keys. */
export interface KeyValueWriter extends KeyLocking {
  contains(key: string): boolean;
  remove(key: string): boolean;
  setBoolean(key: string, value: boolean, options?: WriteOptions): boolean;
  setInt32(key: string, value: number, options?: WriteOptions): boolean;
  setUint32(key: string, value: number, options?: WriteOptions): boolean;
  setInt64(key: string, value: bigint, options?: WriteOptions): boolean;
  setUint64(key: string, value: bigint, options?: WriteOptions): boolean;
  setFloat(key: string, value: number, options?: WriteOptions): boolean;
  setDouble(key: string, value: number, options?: WriteOptions): boolean;
  setString(key: string, value: string, options?: WriteOptions): boolean;
  setBytes(key: string, value: Uint8Array | ArrayBuffer, options?: WriteOptions): boolean;
  setStrings(key: string, values: readonly string[], options?: WriteOptions): boolean;
}

// Registered symbols, so that a key works with a store from another copy of this package.
export const KEY_READ: unique symbol = Symbol.for('mhkv.key.read');
export const KEY_WRITE: unique symbol = Symbol.for('mhkv.key.write');
/** Has the names of a key that is stored under several, all of which are under its own name. */
export const KEY_FIELDS: unique symbol = Symbol.for('mhkv.key.fields');

export interface KeyFields {
  readonly names: readonly string[];
  readonly separator: string;
}

/** The part of a key that says where it is stored. */
export interface NamedKey {
  readonly name: string;
  readonly [KEY_FIELDS]?: KeyFields;
}

/** The names of every key of the store that `key` is stored under. */
export function keyNamesOf(key: string | NamedKey): readonly string[] {
  return typeof key === 'string' ? [key] : (key[KEY_FIELDS]?.names ?? [key.name]);
}

type LiteralHint =
  | ''
  | 0
  | 0n
  | false
  | null
  | undefined
  | { readonly [key: string]: LiteralHint }
  | []
  | LiteralHint[];

/**
 * Any value at all, as a constraint for the value type of a key in functions that take an updater.
 *
 * TypeScript widens the literals in what a callback returns, such as `'dark'` to `string`, unless the
 * constraint of the type parameter it returns has literals in the same place.
 */
export type StorableValue = LiteralHint | {};

export interface MMKVKey<
  T,
  HasDefault extends boolean = boolean,
  Coded extends boolean = boolean,
> {
  readonly name: string;
  readonly hasDefault: HasDefault;
  readonly isCoded: Coded;
  readonly defaultValue: HasDefault extends true ? T : undefined;
  readonly [KEY_FIELDS]?: KeyFields;
  readonly [KEY_READ]: (reader: KeyReader) => HasDefault extends true ? T : T | undefined;
  readonly [KEY_WRITE]: (
    writer: KeyValueWriter,
    value: T,
    options?: WriteOptions,
  ) => boolean;
}

export function isMMKVKey(value: unknown): value is MMKVKey<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    KEY_READ in value &&
    KEY_WRITE in value &&
    typeof (value as MMKVKey<unknown>).name === 'string'
  );
}

/** A key that stores one of the store's own types, with no default and no coding. */
export type PlainKey<Stored> = MMKVKey<Stored, false, false>;

/**
 * Where a value encoded as `Stored` can be kept: under a name, as JSON, when JSON holds it, or in a
 * plain key of its type.
 */
export type KeyTarget<Stored> =
  | (IsJson<Stored> extends true ? string : never)
  | ([Stored] extends [string] ? PlainKey<string> : never)
  | ([Stored] extends [number] ? PlainKey<number> : never)
  | ([Stored] extends [boolean] ? PlainKey<boolean> : never)
  | ([Stored] extends [bigint] ? PlainKey<bigint> : never)
  | ([Stored] extends [Uint8Array] ? PlainKey<Uint8Array> : never)
  | ([Stored] extends [string[]] ? PlainKey<string[]> : never);

/** A value could not be turned into what a key stores, or back. `cause` is what was thrown. */
export class KeyCodingError extends Error {
  readonly key: string;
  readonly operation: 'encode' | 'decode';
  override readonly cause: unknown;

  constructor(key: string, operation: 'encode' | 'decode', cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Could not ${operation} the value for "${key}": ${reason}`);
    this.name = 'KeyCodingError';
    this.key = key;
    this.operation = operation;
    this.cause = cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The `cause` of a `KeyCodingError` for a value that a Standard Schema turned away. */
export class SchemaValidationError extends Error {
  readonly issues: readonly StandardSchemaIssue[];

  constructor(issues: readonly StandardSchemaIssue[]) {
    const messages = issues.map((issue) => issue.message).join('; ');
    super(`Schema validation failed: ${messages || 'invalid value'}`);
    this.name = 'SchemaValidationError';
    this.issues = issues;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function coding<R>(key: string, operation: 'encode' | 'decode', body: () => R): R {
  try {
    return body();
  } catch (error) {
    throw new KeyCodingError(key, operation, error);
  }
}

function validateStandardSchema<T>(schema: StandardSchemaV1<unknown, T>, value: unknown): T {
  const result = schema['~standard'].validate(value);
  if ('then' in result) {
    throw new TypeError('A schema with asynchronous validation cannot be used by a key');
  }
  if (result.issues) throw new SchemaValidationError(result.issues);
  return result.value;
}

/** The options of a JSON key once its overloads have been checked. */
export interface AnyJsonOptions<T> extends JsonKeyOptions<T> {
  readonly schema?: StandardSchemaV1<any, T>;
}

function parseJson<T>(raw: string, options: AnyJsonOptions<T> | undefined): T {
  const json: unknown = JSON.parse(raw, options?.reviver);
  if (options?.schema) return validateStandardSchema(options.schema, json);
  return options?.decode ? options.decode(json) : (json as T);
}

export function decodeJson<T>(key: string, raw: string, options?: AnyJsonOptions<T>): T {
  return coding(key, 'decode', () => parseJson(raw, options));
}

export function encodeJson<T>(key: string, value: T, options?: AnyJsonOptions<T>): string {
  return coding(key, 'encode', () => {
    const raw = JSON.stringify(options?.encode ? options.encode(value) : value, options?.replacer);
    if (raw === undefined) {
      throw new TypeError('Value cannot be serialized as JSON (JSON.stringify returned undefined)');
    }
    // Checks what a read would, so that nothing is stored that cannot be read.
    if (options?.schema) parseJson(raw, options);
    return raw;
  });
}

interface PrimitiveKeyFactory<T, DefaultInput = T> {
  (name: string): MMKVKey<T, false, false>;
  (name: string, options: { readonly default: DefaultInput }): MMKVKey<T, true, false>;
}

function makeKey<T, HasDefault extends boolean, Coded extends boolean>(
  name: string,
  hasDefault: HasDefault,
  isCoded: Coded,
  defaultValue: HasDefault extends true ? T : undefined,
  read: (reader: KeyReader) => T | undefined,
  write: (writer: KeyValueWriter, value: T, options?: WriteOptions) => boolean,
): MMKVKey<T, HasDefault, Coded> {
  return {
    name,
    hasDefault,
    isCoded,
    defaultValue,
    [KEY_READ](reader) {
      const value = read(reader);
      return (value === undefined && hasDefault ? defaultValue : value) as HasDefault extends true
        ? T
        : T | undefined;
    },
    [KEY_WRITE]: write,
  };
}

function hasDefaultOption<T>(
  options: { readonly default?: T } | undefined,
): options is { readonly default: T } {
  return (
    options !== undefined &&
    Object.prototype.hasOwnProperty.call(options, 'default') &&
    options.default !== undefined
  );
}

function primitiveKey<T, DefaultInput = T>(
  readRaw: (reader: KeyValueReader, key: string) => T | undefined,
  writeRaw: (writer: KeyValueWriter, key: string, value: T, options?: WriteOptions) => boolean,
  normalizeDefault: (d: DefaultInput) => T = (d) => d as unknown as T,
): PrimitiveKeyFactory<T, DefaultInput> {
  function factory(name: string, options?: { readonly default?: DefaultInput }) {
    const hasDef = hasDefaultOption(options);
    return makeKey<T, boolean, false>(
      name,
      hasDef,
      false,
      hasDef ? normalizeDefault(options.default) : undefined,
      (r) => readRaw(r, name),
      (w, v, o) => writeRaw(w, name, v, o),
    );
  }
  return factory as PrimitiveKeyFactory<T, DefaultInput>;
}

type JsonName<S extends StandardSchemaV1<any, any>> =
  IsJson<SchemaInput<S>> extends true ? string : never;

function jsonKey<S extends StandardSchemaV1<any, any>>(
  name: JsonName<S>,
  options: SchemaJsonKeyOptions<S> & { readonly default: SchemaOutput<S> },
): MMKVKey<SchemaOutput<S>, true, true>;
function jsonKey<S extends StandardSchemaV1<any, any>>(
  name: JsonName<S>,
  options: SchemaJsonKeyOptions<S>,
): MMKVKey<SchemaOutput<S>, false, true>;
function jsonKey<T>(
  name: string,
  options: JsonKeyOptions<T> & { readonly schema?: undefined; readonly default: T },
): MMKVKey<T, true, true>;
function jsonKey<T>(
  name: string,
  options?: JsonKeyOptions<T> & { readonly schema?: undefined },
): MMKVKey<T, false, true>;
function jsonKey<T>(name: string, options?: AnyJsonOptions<T>): MMKVKey<T, boolean, true> {
  const hasDef = hasDefaultOption(options);
  return makeKey<T, boolean, true>(
    name,
    hasDef,
    true,
    hasDef ? options.default : undefined,
    (r) => {
      const raw = r.getString(name);
      return raw === undefined ? undefined : decodeJson(name, raw, options);
    },
    (w, value, writeOptions) =>
      w.setString(name, encodeJson(name, value, options), writeOptions),
  );
}

function codedKey<T, Stored = string>(
  target: string | PlainKey<Stored>,
  options: ValueCoding<T, NoInfer<Stored>> & { readonly default: T },
): MMKVKey<T, true, true>;
function codedKey<T, Stored = string>(
  target: string | PlainKey<Stored>,
  options: ValueCoding<T, NoInfer<Stored>>,
): MMKVKey<T, false, true>;
function codedKey<T, Stored>(
  target: string | PlainKey<Stored>,
  options: ValueCoding<T, Stored> & { readonly default?: T },
): MMKVKey<T, boolean, true> {
  const hasDef = hasDefaultOption(options);
  const plain =
    typeof target === 'string' ? (Key.string(target) as unknown as PlainKey<Stored>) : target;
  return makeKey<T, boolean, true>(
    plain.name,
    hasDef,
    true,
    hasDef ? options.default : undefined,
    (r) => {
      const stored = plain[KEY_READ](r);
      return stored === undefined
        ? undefined
        : coding(plain.name, 'decode', () => options.decode(stored));
    },
    (w, value, writeOptions) =>
      plain[KEY_WRITE](
        w,
        coding(plain.name, 'encode', () => options.encode(value)),
        writeOptions,
      ),
  );
}

/** Factory for typed keys, which pair a name with the type stored under it or with a coding. */
export const Key = {
  boolean: primitiveKey<boolean>((r, k) => r.getBoolean(k), (w, k, v, o) => w.setBoolean(k, v, o)),
  int32: primitiveKey<number>((r, k) => r.getInt32(k), (w, k, v, o) => w.setInt32(k, v, o)),
  uint32: primitiveKey<number>((r, k) => r.getUint32(k), (w, k, v, o) => w.setUint32(k, v, o)),
  int64: primitiveKey<bigint>((r, k) => r.getInt64(k), (w, k, v, o) => w.setInt64(k, v, o)),
  uint64: primitiveKey<bigint>((r, k) => r.getUint64(k), (w, k, v, o) => w.setUint64(k, v, o)),
  float: primitiveKey<number>((r, k) => r.getFloat(k), (w, k, v, o) => w.setFloat(k, v, o)),
  double: primitiveKey<number>((r, k) => r.getDouble(k), (w, k, v, o) => w.setDouble(k, v, o)),
  string: primitiveKey<string>((r, k) => r.getString(k), (w, k, v, o) => w.setString(k, v, o)),
  bytes: primitiveKey<Uint8Array>((r, k) => r.getBytes(k), (w, k, v, o) => w.setBytes(k, v, o)),
  strings: primitiveKey<string[], readonly string[]>(
    (r, k) => r.getStrings(k),
    (w, k, v, o) => w.setStrings(k, v, o),
    (d) => [...d],
  ),
  /**
   * A value stored as JSON. `schema` is any Standard Schema, and checks a value both as it is read
   * and before it is written. `encode` and `decode` turn a type JSON cannot hold into one it can.
   */
  json: jsonKey,
  /** A value stored through a plain key, such as `Key.bytes('id')`, or as a string under a name. */
  coded: codedKey,
} as const;
