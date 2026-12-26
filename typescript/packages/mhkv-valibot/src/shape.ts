import type { ObjectShape, ValueShape } from 'mhkv-schema';
import type * as v from 'valibot';
import type { ObjectSchema } from './schema.js';

/** Steps of a pipe that give the value they are given. */
type HarmlessStep =
  | { readonly kind: 'validation' | 'metadata' }
  | { readonly type: 'brand' | 'flavor' | 'readonly' };

type TransformsOf<S> = S extends { readonly pipe: readonly [unknown, ...infer Steps] }
  ? Exclude<Steps[number], HarmlessStep>
  : never;

/** The object schema inside of `S`, unless a transform on the way gives something else. */
type SpreadObject<S> = [TransformsOf<S>] extends [never]
  ? S extends { readonly wrapped: infer Inner }
    ? SpreadObject<Inner>
    : Extract<S, ObjectSchema>
  : never;

type PropertyOf<T, K> = K extends keyof T ? T[K] : never;

type ShapeOfObject<
  Entries extends v.ObjectEntries,
  Whole extends v.ObjectSchema<Entries, undefined> = v.ObjectSchema<Entries, undefined>,
> = ObjectShape<{
  [K in keyof Entries & string]: ValibotShape<
    Entries[K],
    PropertyOf<v.InferInput<Whole>, K>,
    PropertyOf<v.InferOutput<Whole>, K>
  >;
}>;

/** The shape of a schema, whose input and output are those it has as part of an object. */
export type ValibotShape<S, Input, Output> = null | undefined extends Input
  ? ValueShape<Input, Output>
  : [SpreadObject<S>] extends [never]
    ? ValueShape<Input, Output>
    : ShapeOfObject<SpreadObject<S>['entries']>;
