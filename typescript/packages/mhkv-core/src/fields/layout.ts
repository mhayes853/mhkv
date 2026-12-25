import { coding, type ValueCoding } from '../coding.js';
import { KEY_ACCEPTS, type PlainKey } from '../keys.js';
import type { StoredValues } from './stored-values.js';

/** An object in the form its schema encodes it to. */
export type EncodedObject = Record<string, unknown>;

/** Where an encoded value is kept, and how it is turned into what its keys store. */
interface Layout {
  readonly keys: readonly PlainKey<any>[];
  encode(value: unknown, into: StoredValues): void;
  decode(values: StoredValues): unknown;
}

/** A value under one key. */
export class ValueLayout implements Layout {
  readonly keys: readonly [PlainKey<any>];
  readonly #coding: ValueCoding<any, any> | undefined;

  constructor(key: PlainKey<any>, valueCoding: ValueCoding<any, any> | undefined) {
    this.keys = [key];
    this.#coding = valueCoding;
  }

  encode(value: unknown, into: StoredValues): void {
    const [key] = this.keys;
    const stored = coding(key.name, 'encode', () => {
      const encoded: unknown = this.#coding ? this.#coding.encode(value) : value;
      if (key[KEY_ACCEPTS]?.(encoded) === false) {
        throw new RangeError(`${String(encoded)} is out of the range of the type it is stored as`);
      }
      return encoded;
    });
    into.set(key.name, stored);
  }

  decode(values: StoredValues): unknown {
    const { name } = this.keys[0];
    const stored = values.get(name);
    return this.#coding ? coding(name, 'decode', () => this.#coding?.decode(stored)) : stored;
  }
}

/**
 * What an encoded object has for a field with no value in the store. An `'empty'` one is an object
 * that has to be there, and is left for its schema to fill in or to turn away.
 */
export type MissingField = 'omitted' | 'null' | 'undefined' | 'empty';

export interface LayoutField<S> {
  /** The name of the field in its schema, and the one in the encoded form of the object. */
  readonly property: string;
  readonly encodedName: string;
  readonly schema: S;
  readonly missing: MissingField;
  readonly layout: ValueLayout | ObjectLayout<S>;
}

/** An object whose fields are each laid out on their own. */
export class ObjectLayout<S> implements Layout {
  readonly fields: readonly LayoutField<S>[];
  readonly keys: readonly PlainKey<any>[];

  constructor(fields: readonly LayoutField<S>[]) {
    this.fields = fields;
    this.keys = fields.flatMap(({ layout }) => layout.keys);
  }

  encode(object: EncodedObject, into: StoredValues): void {
    for (const { encodedName, missing, layout } of this.fields) {
      const value = object[encodedName];
      const isMissing = value === undefined || (value === null && missing === 'null');
      if (!isMissing) layout.encode(value as EncodedObject, into);
    }
  }

  decode(values: StoredValues): EncodedObject {
    const object: EncodedObject = {};
    for (const { encodedName, missing, layout } of this.fields) {
      const isStored = layout.keys.some((key) => values.has(key.name));
      if (isStored || missing === 'empty') object[encodedName] = layout.decode(values);
      else if (missing === 'null') object[encodedName] = null;
      else if (missing === 'undefined') object[encodedName] = undefined;
    }
    return object;
  }
}
