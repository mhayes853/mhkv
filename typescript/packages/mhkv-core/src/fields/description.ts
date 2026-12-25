import type { ValueCoding } from '../coding.js';

/** How a field is stored: in the type of a plain key, or as JSON. */
export type FieldKind = 'boolean' | 'number' | 'string' | 'bigint' | 'bytes' | 'json';

/** What `createFieldsKey` has to know of the schema of a field, or of the object itself. */
export interface FieldDescription<S> {
  /** Whether an object is valid without the field. */
  readonly isOptional?: boolean;
  readonly acceptsNull?: boolean;
  readonly acceptsUndefined?: boolean;
  /** Left out when the field has no values but `null` and `undefined`. */
  readonly kind?: FieldKind;
  /** Turns the field's encoded form into what `kind` stores, and back. */
  readonly coding?: ValueCoding<any, any>;
  /** The schemas of an object's fields, when it can be spread over keys. */
  readonly fields?: Readonly<Record<string, S>>;
  /** The names that the object's encoded form has for its fields, where they differ. */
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

/**
 * Whether a field has to tell `null` from a missing value. A key that is not there can only stand for
 * one of them, so such a field is stored as JSON.
 */
export function distinguishesNull(description: FieldDescription<unknown>): boolean {
  const { acceptsNull, acceptsUndefined, isOptional } = description;
  return acceptsNull === true && (acceptsUndefined === true || isOptional === true);
}

const KINDS_BY_TYPE: Readonly<Record<string, FieldKind>> = {
  boolean: 'boolean',
  number: 'number',
  string: 'string',
  bigint: 'bigint',
};

function describeValue(value: unknown): FieldDescription<never> {
  if (value === null) return { acceptsNull: true };
  if (value === undefined) return { acceptsUndefined: true };
  return { kind: KINDS_BY_TYPE[typeof value] ?? 'json' };
}

/** Describes a field that takes only these values, such as an enum. */
export function describeValues(values: Iterable<unknown>): FieldDescription<never> {
  return describeUnion([...values].map(describeValue));
}

/** Describes a field that takes what any of `members` does, as JSON if they are of several kinds. */
export function describeUnion(
  members: readonly FieldDescription<unknown>[],
): FieldDescription<never> {
  const kinds = new Set(members.flatMap(({ kind }) => kind ?? []));
  const [kind] = kinds;
  return {
    acceptsNull: members.some((member) => member.acceptsNull),
    acceptsUndefined: members.some((member) => member.acceptsUndefined),
    kind: kinds.size > 1 ? 'json' : kind,
  };
}
