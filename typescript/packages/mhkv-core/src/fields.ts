import {
  coding,
  Key,
  KEY_FIELDS,
  KEY_READ,
  KEY_WRITE,
  type IsJson,
  type KeyReader,
  type KeyTarget,
  type KeyValueReader,
  type KeyValueWriter,
  type MMKVKey,
  type PlainKey,
  type ValueCoding,
  type WriteOptions,
} from './keys.js';

// MARK: - Types

type AcceptsBoth<Input> = undefined extends Input ? (null extends Input ? true : false) : false;

/** The key of one field: what it reads and writes, and whether it always has a value. */
export type FieldKey<Input, Output> = undefined extends Input
  ? undefined extends Output
    ? MMKVKey<Exclude<Output, undefined>, false, true>
    : MMKVKey<Output, true, true>
  : null extends Input
    ? MMKVKey<Output, true, true>
    : MMKVKey<Output, false, true>;

/**
 * Makes the plain key that holds a field, such as `Key.int32`, in place of the one chosen for its
 * type. A field that takes both `null` and `undefined` is always JSON, which tells them apart.
 */
export type FieldStorage<Input> =
  AcceptsBoth<Input> extends true
    ? never
    : (name: string) => Exclude<KeyTarget<NonNullable<Input>>, string>;

/**
 * Whether every field of `Input` can be stored: as a boolean, number, string, `bigint` or bytes, as
 * JSON, or as an object of such fields. It is `false` for a field such as a `Date`.
 */
export type IsStorable<Input> = unknown extends Input
  ? true
  : AcceptsBoth<Input> extends true
    ? IsJson<Input>
    : [NonNullable<Input>] extends [bigint] | [Uint8Array]
      ? true
      : IsJson<Input> extends true
        ? true
        : NonNullable<Input> extends readonly unknown[] | ((...args: never[]) => unknown)
          ? false
          : NonNullable<Input> extends object
            ? IsStorableObject<NonNullable<Input>>
            : false;

type IsStorableObject<Input> = string extends keyof Input
  ? false
  : false extends { [K in keyof Input]-?: IsStorable<Input[K]> }[keyof Input]
    ? false
    : true;

/**
 * An object stored with a key for each of its fields. It is a key like any other, and `fields` has
 * the key of each field on its own, nested as the object is.
 */
export interface MMKVFieldsKey<T, HasDefault extends boolean, Fields>
  extends MMKVKey<T, HasDefault, true> {
  readonly fields: Fields;
}

export interface FieldsKeyOptions {
  /** Joins the prefix and the names along the path to a field. Defaults to `'.'`. */
  readonly separator?: string;
}

// MARK: - Describing Schemas

/** How a schema stores a field: in the type of a plain key, or as JSON. */
export type FieldKind = 'boolean' | 'number' | 'string' | 'bigint' | 'bytes' | 'json';

/** What `createFieldsKey` has to know of the schema of one field, or of the object itself. */
export interface FieldDescription<S> {
  /** Whether an object is valid without the field. */
  readonly isOptional?: boolean;
  readonly acceptsNull?: boolean;
  readonly acceptsUndefined?: boolean;
  /** How the field is stored. It is not used for an object with `fields`. */
  readonly kind: FieldKind;
  /** Turns the field's encoded form into what `kind` stores, and back. */
  readonly coding?: ValueCoding<any, any>;
  /** The schemas of an object's fields, when it can be spread over keys. */
  readonly fields?: Readonly<Record<string, S>>;
  /** The names the object's encoded form has for its fields, where they differ. */
  readonly encodedNames?: Readonly<Record<string, string>>;
}

/** Lets `createFieldsKey` use the schemas of a library. */
export interface FieldSchemaAdapter<S> {
  describe(schema: S): FieldDescription<S>;
  /** An object schema with these fields. */
  object(fields: Readonly<Record<string, S>>): S;
  /** Encodes and decodes the values of an object schema that is found at `path`. */
  coding(schema: S, path: readonly string[]): ValueCoding<any, any>;
}

type StorageOverrides = { readonly [field: string]: StorageOverrides | StorageFactory | undefined };
type StorageFactory = (name: string) => PlainKey<any>;

const STORAGE: Readonly<Record<FieldKind, StorageFactory>> = {
  boolean: Key.boolean,
  number: Key.double,
  string: Key.string,
  bigint: Key.int64,
  bytes: Key.bytes,
  json: Key.json as unknown as StorageFactory,
};

// MARK: - Reading And Writing

type EncodedObject = Record<string, unknown>;

const PRIMITIVES = [
  'Boolean',
  'Int32',
  'Uint32',
  'Int64',
  'Uint64',
  'Float',
  'Double',
  'String',
  'Bytes',
  'Strings',
] as const;

type Primitive = (typeof PRIMITIVES)[number];

/**
 * Writes that wait until every field has been encoded, and that can be read back before then, to
 * check what a store would hold.
 */
interface PendingWrites extends KeyValueReader {
  remove(key: string): void;
  /** Writes everything as one change, and returns whether the store took all of it. */
  apply(writer: KeyValueWriter, options: WriteOptions | undefined): boolean;
}

function assertFits(type: Primitive, value: unknown): void {
  const fits =
    type === 'Int64'
      ? BigInt.asIntN(64, value as bigint) === value
      : type === 'Uint64'
        ? BigInt.asUintN(64, value as bigint) === value
        : type === 'Int32'
          ? ((value as number) | 0) === value
          : type === 'Uint32'
            ? (value as number) >>> 0 === value
            : true;
  if (!fits) throw new RangeError(`${String(value)} is not a valid ${type.toLowerCase()}`);
}

function createPendingWrites(): PendingWrites {
  const values = new Map<string, unknown>();
  const removals = new Set<string>();
  const writes: ((writer: KeyValueWriter, options: WriteOptions | undefined) => boolean)[] = [];
  const pending: Record<string, unknown> = {
    remove(key: string) {
      removals.add(key);
    },
    apply(writer: KeyValueWriter, options: WriteOptions | undefined) {
      let isApplied = true;
      const { locked } = writer.withExclusiveLock(() => {
        for (const write of writes) isApplied = write(writer, options) && isApplied;
        for (const key of removals) {
          // A store that turns writes away says the same of a removal as of a key it does not have.
          if (!writer.remove(key) && writer.contains(key)) isApplied = false;
        }
      });
      return locked && isApplied;
    },
  };
  for (const type of PRIMITIVES) {
    pending[`get${type}`] = (key: string) => values.get(key);
    pending[`set${type}`] = (key: string, value: never) => {
      coding(key, 'encode', () => assertFits(type, value));
      values.set(key, value);
      writes.push((writer, options) => writer[`set${type}`](key, value, options));
      return true;
    };
  }
  return pending as unknown as PendingWrites;
}

/** A field, or an object of fields, as part of the encoded form of the object it belongs to. */
interface Entry {
  /** The names of the keys it is stored under. */
  readonly names: readonly string[];
  /** Adds the stored value to `object`, and returns whether any of its keys has one. */
  readInto(object: EncodedObject, reader: KeyValueReader): boolean;
  writeFrom(object: EncodedObject, pending: PendingWrites): void;
}

/** Adds what a missing value stands for to `object`, unless the property is to be left out. */
function setMissing(object: EncodedObject, name: string, description: FieldDescription<unknown>) {
  if (description.isOptional) return;
  if (isNullMissing(description)) object[name] = null;
  else if (description.acceptsUndefined) object[name] = undefined;
}

const isMissing = (value: unknown, description: FieldDescription<unknown>): boolean =>
  value === undefined || (value === null && isNullMissing(description));

/** A key that is not there can only stand for one of `null` and `undefined`. */
const isNullMissing = ({ acceptsNull, acceptsUndefined, isOptional }: FieldDescription<unknown>) =>
  acceptsNull === true && !acceptsUndefined && !isOptional;

function valueEntry(
  key: PlainKey<any>,
  encodedName: string,
  description: FieldDescription<unknown>,
): Entry {
  const { coding: stored } = description;
  return {
    names: [key.name],
    readInto(object, reader) {
      const value = key[KEY_READ](reader as KeyReader);
      if (value === undefined) {
        setMissing(object, encodedName, description);
        return false;
      }
      object[encodedName] = stored
        ? coding(key.name, 'decode', () => stored.decode(value))
        : value;
      return true;
    },
    writeFrom(object, pending) {
      const value = object[encodedName];
      if (isMissing(value, description)) {
        pending.remove(key.name);
        return;
      }
      const storable = stored ? coding(key.name, 'encode', () => stored.encode(value)) : value;
      key[KEY_WRITE](pending as unknown as KeyValueWriter, storable);
    },
  };
}

function objectEntry(
  entries: readonly Entry[],
  encodedName: string,
  description: FieldDescription<unknown>,
): Entry {
  return {
    names: entries.flatMap((entry) => entry.names),
    readInto(object, reader) {
      const value: EncodedObject = {};
      const isFound = readEntries(entries, value, reader);
      // An object that has to be there is left for its schema to fill in or to turn away.
      if (isFound || !(description.isOptional || description.acceptsNull || description.acceptsUndefined)) {
        object[encodedName] = value;
      } else {
        setMissing(object, encodedName, description);
      }
      return isFound;
    },
    writeFrom(object, pending) {
      const value = (object[encodedName] ?? {}) as EncodedObject;
      for (const entry of entries) entry.writeFrom(value, pending);
    },
  };
}

function readEntries(
  entries: readonly Entry[],
  object: EncodedObject,
  reader: KeyValueReader,
): boolean {
  let isFound = false;
  for (const entry of entries) isFound = entry.readInto(object, reader) || isFound;
  return isFound;
}

/** Reads several keys as one state of the store, which a write by another process cannot split. */
function readTogether(entries: readonly Entry[], reader: KeyReader): EncodedObject | undefined {
  const read = (): EncodedObject | undefined => {
    const object: EncodedObject = {};
    return readEntries(entries, object, reader) ? object : undefined;
  };
  let object: EncodedObject | undefined;
  const result = reader.withExclusiveLock(() => {
    object = read();
  });
  return result.locked ? object : read();
}

/**
 * Encodes every field before any is written, and decodes them again, so that nothing is stored that
 * could not be read.
 */
function encodeEntries(
  name: string,
  entries: readonly Entry[],
  encode: () => EncodedObject,
  decode: (object: EncodedObject) => unknown,
): PendingWrites {
  const object = coding(name, 'encode', encode);
  const pending = createPendingWrites();
  for (const entry of entries) entry.writeFrom(object, pending);
  const stored: EncodedObject = {};
  readEntries(entries, stored, pending);
  coding(name, 'encode', () => decode(stored));
  return pending;
}

// MARK: - Making Keys

function fieldKey<S>(
  entry: Entry,
  name: string,
  property: string,
  schema: S,
  description: FieldDescription<S>,
  path: readonly string[],
  adapter: FieldSchemaAdapter<S>,
): MMKVKey<unknown, boolean, true> {
  // A schema only treats a field as missing when it is part of an object.
  const container = adapter.coding(adapter.object({ [property]: schema }), path);
  const decode = (object: EncodedObject): unknown =>
    (container.decode(object) as EncodedObject)[property];
  const missing = (): unknown => {
    const object: EncodedObject = {};
    setMissing(object, property, description);
    return decode(object);
  };
  const hasMissingValue =
    description.isOptional || description.acceptsNull || description.acceptsUndefined;
  const hasDefault = hasMissingValue === true && missing() !== undefined;
  return {
    name,
    hasDefault,
    isCoded: true,
    get defaultValue() {
      return hasDefault ? missing() : undefined;
    },
    [KEY_READ](reader) {
      const object: EncodedObject = {};
      const isFound = entry.readInto(object, reader);
      if (!isFound && !hasDefault) return undefined;
      return coding(name, 'decode', () => decode(object));
    },
    [KEY_WRITE](writer, value, options) {
      const encode = () => container.encode({ [property]: value }) as EncodedObject;
      return encodeEntries(name, [entry], encode, decode).apply(writer, options);
    },
  };
}

/**
 * A key for an object that is stored with a key for each of its fields, for a package that supports
 * a schema library, such as `mhkv-zod`. `adapter` describes the library's schemas.
 */
export function createFieldsKey<S>(
  prefix: string,
  schema: S,
  adapter: FieldSchemaAdapter<S>,
  options: FieldsKeyOptions & { readonly default?: unknown; readonly storage?: unknown } = {},
): MMKVFieldsKey<any, any, any> {
  const { separator = '.' } = options;

  function spread(
    fields: Readonly<Record<string, S>>,
    encodedNames: Readonly<Record<string, string>> | undefined,
    path: readonly string[],
    storedPath: string,
    overrides: StorageOverrides | undefined,
    ancestors: readonly unknown[],
  ): { readonly entries: Entry[]; readonly keys: Record<string, unknown> } {
    const entries: Entry[] = [];
    const keys: Record<string, unknown> = {};
    for (const [property, field] of Object.entries(fields)) {
      const encodedName = encodedNames?.[property] ?? property;
      const name = storedPath === '' ? encodedName : storedPath + separator + encodedName;
      const description = adapter.describe(field);
      const override = overrides?.[property];
      const isJson = description.acceptsNull && !isNullMissing(description);

      if (description.fields && !isJson) {
        if (ancestors.includes(description.fields)) {
          throw new TypeError(
            `"${name}" has the schema of an object it is part of, which would take keys without end. Make it a lazy schema, which is stored as JSON.`,
          );
        }
        const nested = spread(
          description.fields,
          description.encodedNames,
          [...path, property],
          name,
          override as StorageOverrides | undefined,
          [...ancestors, description.fields],
        );
        entries.push(objectEntry(nested.entries, encodedName, description));
        keys[property] = nested.keys;
        continue;
      }

      const makeStorage =
        (override as StorageFactory | undefined) ?? STORAGE[isJson ? 'json' : description.kind];
      const storage = makeStorage(name);
      entries.push(valueEntry(storage, encodedName, description));
      keys[property] = fieldKey(
        valueEntry(storage, property, description),
        name,
        property,
        field,
        description,
        path,
        adapter,
      );
    }
    return { entries, keys };
  }

  const { fields, encodedNames } = adapter.describe(schema);
  if (!fields) {
    throw new TypeError(
      `The schema of "${prefix}" is not that of an object with fields that are known, so it has no keys to be stored under`,
    );
  }
  const { entries, keys } = spread(
    fields,
    encodedNames,
    [],
    prefix,
    options.storage as StorageOverrides | undefined,
    [fields],
  );
  const names = entries.flatMap((entry) => entry.names);
  if (new Set(names).size !== names.length) {
    throw new TypeError(`Two fields of "${prefix}" would be stored under one key`);
  }

  const whole = adapter.coding(schema, []);
  const defaultValue = options.default;
  const hasDefault = defaultValue !== undefined;
  return {
    name: prefix,
    fields: keys,
    hasDefault,
    isCoded: true,
    defaultValue,
    [KEY_FIELDS]: { names, separator },
    [KEY_READ](reader) {
      const object = readTogether(entries, reader);
      return object === undefined
        ? defaultValue
        : coding(prefix, 'decode', () => whole.decode(object));
    },
    [KEY_WRITE](writer, value, writeOptions) {
      return encodeEntries(prefix, entries, () => whole.encode(value), whole.decode).apply(
        writer,
        writeOptions,
      );
    },
  };
}
