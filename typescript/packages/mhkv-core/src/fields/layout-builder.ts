import type { ValueCoding } from '../coding.js';
import { Key, type PlainKey } from '../keys.js';
import {
  distinguishesNull,
  type FieldDescription,
  type FieldKind,
  type FieldSchemaAdapter,
} from './description.js';
import { ObjectLayout, ValueLayout, type LayoutField, type MissingField } from './layout.js';

type StorageFactory = (name: string) => PlainKey<any>;

/** A `FieldStorage`, once the types of its shape have been checked. */
export type AnyFieldStorage =
  | { readonly [field: string]: AnyFieldStorage | undefined }
  | StorageFactory;

const STORAGE: Readonly<Record<FieldKind, StorageFactory>> = {
  boolean: Key.boolean,
  number: Key.double,
  string: Key.string,
  bigint: Key.int64,
  bytes: Key.bytes,
  json: Key.string,
};

const JSON_CODING: ValueCoding<unknown, string> = {
  encode(value) {
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('The value cannot be serialized as JSON');
    return json;
  },
  decode: (json) => JSON.parse(json),
};

function compose(
  outer: ValueCoding<any, any> | undefined,
  inner: ValueCoding<any, any>,
): ValueCoding<any, any> {
  if (outer === undefined) return inner;
  return {
    encode: (value) => inner.encode(outer.encode(value)),
    decode: (stored) => outer.decode(inner.decode(stored)),
  };
}

function missingField(description: FieldDescription<unknown>, isObject: boolean): MissingField {
  if (description.isOptional) return 'omitted';
  if (description.acceptsUndefined) return 'undefined';
  if (description.acceptsNull) return 'null';
  return isObject ? 'empty' : 'omitted';
}

/** Where a field is among those of the object being laid out. */
interface FieldPosition<S> {
  readonly name: string;
  readonly storage: AnyFieldStorage | undefined;
  /** The fields of each object the field is part of, to notice a schema that contains itself. */
  readonly ancestors: readonly FieldDescription<S>['fields'][];
}

/** Chooses the key of each field of a schema. */
export class LayoutBuilder<S> {
  readonly #adapter: FieldSchemaAdapter<S>;
  readonly #separator: string;

  constructor(adapter: FieldSchemaAdapter<S>, separator: string) {
    this.#adapter = adapter;
    this.#separator = separator;
  }

  build(schema: S, prefix: string, storage: AnyFieldStorage | undefined): ObjectLayout<S> {
    const description = this.#adapter.describe(schema);
    if (description.fields === undefined) {
      throw new TypeError(
        `The schema of "${prefix}" is not that of an object with fields that are known, so it has no keys to be stored under`,
      );
    }
    const layout = this.#object(description, { name: prefix, storage, ancestors: [] });
    if (new Set(layout.keys.map((key) => key.name)).size !== layout.keys.length) {
      throw new TypeError(`Two fields of "${prefix}" would be stored under one key`);
    }
    return layout;
  }

  #object(description: FieldDescription<S>, position: FieldPosition<S>): ObjectLayout<S> {
    const { fields = {}, encodedNames } = description;
    if (position.ancestors.includes(fields)) {
      throw new TypeError(
        `"${position.name}" has the schema of an object it is part of, which would take keys without end. Make it a lazy schema, which is stored as JSON.`,
      );
    }
    return new ObjectLayout(
      Object.entries(fields).map(([property, schema]) =>
        this.#field(property, encodedNames?.[property] ?? property, schema, {
          ...position,
          ancestors: [...position.ancestors, fields],
        }),
      ),
    );
  }

  #field(
    property: string,
    encodedName: string,
    schema: S,
    parent: FieldPosition<S>,
  ): LayoutField<S> {
    const description = this.#adapter.describe(schema);
    const position: FieldPosition<S> = {
      ...parent,
      name: parent.name === '' ? encodedName : parent.name + this.#separator + encodedName,
      storage: typeof parent.storage === 'object' ? parent.storage[property] : undefined,
    };
    const isObject = description.fields !== undefined && !distinguishesNull(description);
    return {
      property,
      encodedName,
      schema,
      missing: missingField(description, isObject),
      layout: isObject
        ? this.#object(description, position)
        : this.#value(description, position),
    };
  }

  #value(description: FieldDescription<S>, { name, storage }: FieldPosition<S>): ValueLayout {
    if (typeof storage === 'function') return new ValueLayout(storage(name), description.coding);
    const kind = distinguishesNull(description) ? 'json' : (description.kind ?? 'json');
    const valueCoding =
      kind === 'json' ? compose(description.coding, JSON_CODING) : description.coding;
    return new ValueLayout(STORAGE[kind](name), valueCoding);
  }
}
