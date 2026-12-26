import type { MMKVKey, ValueCoding } from 'mhkv-core';
import { codedWriter, coding, KEY_FIELDS, KEY_READ } from 'mhkv-core/keys';
import type { FieldSchemaAdapter } from './description.js';
import { LayoutBuilder, type AnyFieldStorage } from './layout-builder.js';
import { ObjectLayout, type EncodedObject, type LayoutField } from './layout.js';
import type { FieldStorage } from './shape.js';
import { readStoredValues, writeStoredValues, type StoredValues } from './stored-values.js';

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

/** The options of a key for an object of this shape. */
export interface FieldsOptions<Shape> extends FieldsKeyOptions {
  /** Stores some of the fields in another type than the one chosen for them, such as `Key.int32`. */
  readonly storage?: FieldStorage<Shape>;
}

/** The options of `createFieldsKey`, once the types of its shape have been checked. */
export interface AnyFieldsKeyOptions extends FieldsKeyOptions {
  readonly default?: unknown;
  readonly storage?: unknown;
}

/** Makes a key whose value is encoded to an object, which `layout` spreads over the store's keys. */
function layoutKey<S>(
  name: string,
  layout: ObjectLayout<S>,
  objectCoding: ValueCoding<unknown, EncodedObject>,
  defaultValue: () => unknown,
): MMKVKey<unknown, boolean, true> {
  const encode = (value: unknown): StoredValues => {
    const values: StoredValues = new Map();
    layout.encode(
      coding(name, 'encode', () => objectCoding.encode(value)),
      values,
    );
    // Checks what a read would, so that nothing is stored that cannot be read.
    const encoded = layout.decode(values);
    coding(name, 'encode', () => objectCoding.decode(encoded));
    return values;
  };
  return {
    name,
    hasDefault: defaultValue() !== undefined,
    isCoded: true,
    get defaultValue() {
      return defaultValue();
    },
    [KEY_READ](reader) {
      const values = readStoredValues(reader, layout.keys);
      if (values.size === 0) return coding(name, 'decode', defaultValue);
      const encoded = layout.decode(values);
      return coding(name, 'decode', () => objectCoding.decode(encoded));
    },
    ...codedWriter((value) => {
      const values = encode(value);
      return (writer, options) => writeStoredValues(writer, layout.keys, values, options);
    }),
  };
}

/** Makes the keys of the fields of `layout`, which is that of the object at `path`. */
function fieldKeys<S>(
  layout: ObjectLayout<S>,
  path: readonly string[],
  adapter: FieldSchemaAdapter<S>,
): Record<string, unknown> {
  const keyOf = (field: LayoutField<S>): unknown =>
    field.layout instanceof ObjectLayout
      ? fieldKeys(field.layout, [...path, field.property], adapter)
      : valueKey(field, field.layout.keys[0].name, path, adapter);
  return Object.fromEntries(layout.fields.map((field) => [field.property, keyOf(field)]));
}

function valueKey<S>(
  field: LayoutField<S>,
  name: string,
  path: readonly string[],
  adapter: FieldSchemaAdapter<S>,
): MMKVKey<unknown, boolean, true> {
  const { property, schema } = field;
  // The field as the only one of an object, since a schema only treats it as missing in an object.
  const layout = new ObjectLayout([{ ...field, encodedName: property }]);
  const container = adapter.coding(adapter.object({ [property]: schema }), path);
  const decode = (object: EncodedObject): unknown => container.decode(object)[property];

  const missing = layout.decode(new Map());
  const isValidWhenMissing = adapter.describe(schema).isOptional || property in missing;
  return layoutKey(
    name,
    layout,
    { encode: (value) => container.encode({ [property]: value }), decode },
    () => (isValidWhenMissing ? decode(missing) : undefined),
  );
}

/**
 * A key for an object that is stored with a key for each of its fields, for a package that supports
 * a schema library, such as `mhkv-zod`. `adapter` describes the library's schemas.
 */
export function createFieldsKey<S>(
  prefix: string,
  schema: S,
  adapter: FieldSchemaAdapter<S>,
  options: AnyFieldsKeyOptions = {},
): MMKVFieldsKey<any, any, any> {
  const { separator = '.' } = options;
  const storage = options.storage as AnyFieldStorage | undefined;
  const layout = new LayoutBuilder(adapter, separator).build(schema, prefix, storage);
  return {
    ...layoutKey(prefix, layout, adapter.coding(schema, []), () => options.default),
    defaultValue: options.default,
    fields: fieldKeys(layout, [], adapter),
    [KEY_FIELDS]: { names: layout.keys.map((key) => key.name), separator },
  };
}
