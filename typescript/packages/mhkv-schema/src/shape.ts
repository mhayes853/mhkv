import type { IsJson, KeyTarget, MMKVKey } from 'mhkv-core';

/**
 * The shape of an object that is spread over keys, worked out from the types of a schema library. It
 * only exists as a type, and is what the types below are made from, whichever library it is.
 */
export interface ObjectShape<Fields> {
  readonly fields: Fields;
}

/** The shape of a field with one key, which stores `Input` and is read as `Output`. */
export interface ValueShape<Input, Output> {
  readonly input: Input;
  readonly output: Output;
}

/** Whether a field takes both `null` and `undefined`, which only JSON can tell apart. */
type TakesBoth<Input> = null | undefined extends Input ? true : false;

/**
 * The shape of a schema, given the shapes of its fields, or `never` when it is not that of an object
 * with fields that are known. An object that has to tell `null` from a missing value has one key.
 */
export type ShapeFrom<Input, Output, Fields> =
  TakesBoth<Input> extends true
    ? ValueShape<Input, Output>
    : [Fields] extends [never]
      ? ValueShape<Input, Output>
      : ObjectShape<Fields>;

/** The type of a property as part of its object, where it may be optional. */
export type PropertyOf<T, K> = K extends keyof T ? T[K] : never;

/** Whether a field has a value even when it has none in the store: a default, or `null`. */
type ReadsWhenMissing<Input, Output> = [undefined, undefined] extends [Input, Output]
  ? false
  : [Extract<Input, null | undefined>] extends [never]
    ? false
    : true;

type FieldKey<Input, Output> =
  ReadsWhenMissing<Input, Output> extends true
    ? MMKVKey<Output, true, true>
    : MMKVKey<Exclude<Output, undefined>, false, true>;

/** The keys of the fields of a shape, nested as the object is. */
export type FieldKeys<Shape> =
  Shape extends ObjectShape<infer Fields>
    ? { readonly [K in keyof Fields]: FieldKeys<Fields[K]> }
    : Shape extends ValueShape<infer Input, infer Output>
      ? FieldKey<Input, Output>
      : never;

type StorageFactory<Input> =
  TakesBoth<Input> extends true
    ? never
    : (name: string) => Exclude<KeyTarget<NonNullable<Input>>, string>;

/**
 * What makes the plain keys of some of a shape's fields, such as `Key.int32`, in place of the ones
 * chosen for their types. A field that takes both `null` and `undefined` is always stored as JSON.
 */
export type FieldStorage<Shape> =
  Shape extends ObjectShape<infer Fields>
    ? { readonly [K in keyof Fields]?: FieldStorage<Fields[K]> }
    : Shape extends ValueShape<infer Input, unknown>
      ? StorageFactory<Input>
      : never;

type IsStorableValue<Input> = [NonNullable<Input>] extends [bigint] | [Uint8Array]
  ? TakesBoth<Input> extends true
    ? false
    : true
  : IsJson<Input>;

/**
 * Whether every field of a shape can be stored without a coding: in one of the store's own types, or
 * as JSON. It is `false` when one of them is a type such as a `Date`.
 */
export type IsStorable<Shape> =
  Shape extends ObjectShape<infer Fields>
    ? false extends { [K in keyof Fields]: IsStorable<Fields[K]> }[keyof Fields]
      ? false
      : true
    : Shape extends ValueShape<infer Input, unknown>
      ? IsStorableValue<Input>
      : false;

/** Turns away a schema that is not that of an object with known fields, when a parameter's type. */
export type Spreadable<Shape> = Shape extends ObjectShape<unknown> ? unknown : never;

/** Also turns away a field that needs a coding, for a library that does not make one itself. */
export type SpreadableAsIs<Shape> = IsStorable<Shape> extends true ? Spreadable<Shape> : never;
