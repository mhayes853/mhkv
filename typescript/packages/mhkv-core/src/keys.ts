import { coding, type ValueCoding } from './coding.js';
import type { Expiry } from './expiry.js';
import {
  decodeJson,
  encodeJson,
  type AnyJsonOptions,
  type IsJson,
  type JsonKeyOptions,
  type SchemaJsonKeyOptions,
} from './json.js';
import type { SchemaInput, SchemaOutput, StandardSchemaV1 } from './standard-schema.js';

export type KeyResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown };

export interface WriteOptions {
  readonly expiry?: Expiry;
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
const KEY_PREPARE: unique symbol = Symbol.for('mhkv.key.prepare');
/** Has whether a plain key's type can hold a value, for a type with a range of its own. */
export const KEY_ACCEPTS: unique symbol = Symbol.for('mhkv.key.accepts');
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
  readonly [KEY_ACCEPTS]?: (value: unknown) => boolean;
  readonly [KEY_READ]: (reader: KeyReader) => HasDefault extends true ? T : T | undefined;
  readonly [KEY_PREPARE]?: (value: T) => PreparedWrite;
  readonly [KEY_WRITE]: (
    writer: KeyValueWriter,
    value: T,
    options?: WriteOptions,
  ) => boolean;
}

type PreparedWrite = (writer: KeyValueWriter, options?: WriteOptions) => boolean;
type KeyWriter<T> = Pick<MMKVKey<T>, typeof KEY_WRITE | typeof KEY_PREPARE>;

/** Share a coded key's encoding step between individual writes and batches. */
export function codedWriter<T>(prepare: (value: T) => PreparedWrite): KeyWriter<T> {
  return {
    [KEY_PREPARE]: prepare,
    [KEY_WRITE]: (writer, value, options) => prepare(value)(writer, options),
  };
}

/** Encode once, so a batch can finish all its coding before writing anything. */
export function prepareWrite<T>(key: MMKVKey<T>, value: NoInfer<T>): PreparedWrite {
  const prepare = key[KEY_PREPARE];
  if (prepare) return prepare(value);
  return (writer, options) => key[KEY_WRITE](writer, value, options);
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
  writer: KeyWriter<T>,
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
    ...writer,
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

interface PrimitiveKeyType<T, DefaultInput> {
  read(reader: KeyValueReader, key: string): T | undefined;
  write(writer: KeyValueWriter, key: string, value: T, options?: WriteOptions): boolean;
  /** Whether the type can hold `value`. Left out for a type that holds every `T`. */
  accepts?(value: T): boolean;
  copyDefault?(value: DefaultInput): T;
}

function primitiveKey<T, DefaultInput extends T | Readonly<T> = T>(
  type: PrimitiveKeyType<T, DefaultInput>,
): PrimitiveKeyFactory<T, DefaultInput> {
  const { copyDefault = (value: DefaultInput) => value as T } = type;
  function factory(name: string, options?: { readonly default?: DefaultInput }) {
    const hasDef = hasDefaultOption(options);
    const key = makeKey<T, boolean, false>(
      name,
      hasDef,
      false,
      hasDef ? copyDefault(options.default) : undefined,
      (reader) => type.read(reader, name),
      { [KEY_WRITE]: (writer, value, options) => type.write(writer, name, value, options) },
    );
    return type.accepts ? { ...key, [KEY_ACCEPTS]: type.accepts } : key;
  }
  return factory as PrimitiveKeyFactory<T, DefaultInput>;
}

const isIntegerBetween =
  (minimum: number, maximum: number) =>
  (value: number): boolean =>
    Number.isInteger(value) && value >= minimum && value <= maximum;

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
    codedWriter((value) => {
      const raw = encodeJson(name, value, options);
      return (writer, options) => writer.setString(name, raw, options);
    }),
  );
}

/**
 * Encodes what `key` stores. Throws a `KeyCodingError` when its type cannot hold it, such as `1.5` in
 * an `int32`.
 */
export function encodeFor<Stored>(key: PlainKey<Stored>, encode: () => Stored): Stored {
  return coding(key.name, 'encode', () => {
    const stored = encode();
    if (key[KEY_ACCEPTS]?.(stored) === false) {
      throw new RangeError(`${String(stored)} is out of the range of the type it is stored as`);
    }
    return stored;
  });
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
    codedWriter((value) => {
      const stored = encodeFor(plain, () => options.encode(value));
      // Checks what a read would, so that nothing is stored that cannot be read.
      coding(plain.name, 'encode', () => options.decode(stored));
      return (writer, options) => plain[KEY_WRITE](writer, stored, options);
    }),
  );
}

/** Factory for typed keys, which pair a name with the type stored under it or with a coding. */
export const Key = {
  boolean: primitiveKey<boolean>({
    read: (r, k) => r.getBoolean(k),
    write: (w, k, v, o) => w.setBoolean(k, v, o),
  }),
  int32: primitiveKey<number>({
    read: (r, k) => r.getInt32(k),
    write: (w, k, v, o) => w.setInt32(k, v, o),
    accepts: isIntegerBetween(-(2 ** 31), 2 ** 31 - 1),
  }),
  uint32: primitiveKey<number>({
    read: (r, k) => r.getUint32(k),
    write: (w, k, v, o) => w.setUint32(k, v, o),
    accepts: isIntegerBetween(0, 2 ** 32 - 1),
  }),
  int64: primitiveKey<bigint>({
    read: (r, k) => r.getInt64(k),
    write: (w, k, v, o) => w.setInt64(k, v, o),
    accepts: (value) => BigInt.asIntN(64, value) === value,
  }),
  uint64: primitiveKey<bigint>({
    read: (r, k) => r.getUint64(k),
    write: (w, k, v, o) => w.setUint64(k, v, o),
    accepts: (value) => BigInt.asUintN(64, value) === value,
  }),
  float: primitiveKey<number>({
    read: (r, k) => r.getFloat(k),
    write: (w, k, v, o) => w.setFloat(k, v, o),
  }),
  double: primitiveKey<number>({
    read: (r, k) => r.getDouble(k),
    write: (w, k, v, o) => w.setDouble(k, v, o),
  }),
  string: primitiveKey<string>({
    read: (r, k) => r.getString(k),
    write: (w, k, v, o) => w.setString(k, v, o),
  }),
  bytes: primitiveKey<Uint8Array>({
    read: (r, k) => r.getBytes(k),
    write: (w, k, v, o) => w.setBytes(k, v, o),
  }),
  strings: primitiveKey<string[], readonly string[]>({
    read: (r, k) => r.getStrings(k),
    write: (w, k, v, o) => w.setStrings(k, v, o),
    copyDefault: (value) => [...value],
  }),
  /**
   * A value stored as JSON. `schema` is any Standard Schema, and checks a value both as it is read
   * and before it is written. `encode` and `decode` turn a type JSON cannot hold into one it can, and
   * a value that `decode` would throw for is not written.
   */
  json: jsonKey,
  /**
   * A value stored through a plain key, such as `Key.bytes('id')`, or as a string under a name. One
   * that `decode` would throw for, or that is out of the range of the key's type, is not written.
   */
  coded: codedKey,
} as const;
