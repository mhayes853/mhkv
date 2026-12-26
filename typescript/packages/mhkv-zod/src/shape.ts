import type { ObjectShape, ValueShape } from 'mhkv-schema';
import type * as z from 'zod/v4/core';

/** The definitions of schemas that wrap another, and take and give the values that it does. */
interface WrapperDef<Inner> {
  type: 'optional' | 'nullable' | 'default' | 'prefault' | 'nonoptional' | 'readonly' | 'catch';
  innerType: Inner;
}

type Unwrapped<S> = S extends { _zod: { def: WrapperDef<infer Inner> } } ? Unwrapped<Inner> : S;

type PropertyOf<T, K> = K extends keyof T ? T[K] : never;

type ShapeOfObject<S extends z.$ZodObject> = ObjectShape<{
  [K in keyof S['_zod']['def']['shape'] & string]: ZodShape<
    S['_zod']['def']['shape'][K],
    PropertyOf<z.input<S>, K>,
    PropertyOf<z.output<S>, K>
  >;
}>;

/** An object that keeps fields its schema does not name, whose keys cannot be known. */
type IsLoose<S extends z.$ZodObject> = string extends keyof z.input<S> ? true : false;

/** The shape of a schema, whose input and output are those it has as part of an object. */
export type ZodShape<S, Input = z.input<S>, Output = z.output<S>> = null | undefined extends Input
  ? ValueShape<Input, Output>
  : Unwrapped<S> extends infer Inner extends z.$ZodObject
    ? IsLoose<Inner> extends true
      ? ValueShape<Input, Output>
      : ShapeOfObject<Inner>
    : ValueShape<Input, Output>;
