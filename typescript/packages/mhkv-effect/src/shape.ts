import type { Schema } from 'effect';
import type { PropertyOf, ShapeFrom } from 'mhkv-schema';

/**
 * The fields of the struct or class inside of `S`. A `decodeTo` is taken to be a renaming, which is
 * checked when the key is made.
 */
type FieldSchemasOf<S> = S extends { readonly fields: infer Fields extends Schema.Struct.Fields }
  ? Fields
  : FieldSchemasOf<InnerSchema<S>>;

type InnerSchema<S> = S extends { readonly schema: infer Inner }
  ? Inner
  : S extends { readonly members: readonly [infer Member, Schema.Null | Schema.Undefined] }
    ? Member
    : S extends { readonly from: unknown; readonly to: infer To }
      ? To
      : never;

type ShapesOfFields<Fields extends Schema.Struct.Fields> = {
  [K in keyof Fields & string]: SchemaShape<
    Fields[K],
    PropertyOf<Schema.Struct.Encoded<Pick<Fields, K>>, K>,
    PropertyOf<Schema.Struct.Type<Pick<Fields, K>>, K>
  >;
};

type FieldsOf<S> = [FieldSchemasOf<S>] extends [never] ? never : ShapesOfFields<FieldSchemasOf<S>>;

/** The shape of a schema, whose encoded form and type are those it has as part of a struct. */
export type SchemaShape<S, Encoded, Type> = ShapeFrom<Encoded, Type, FieldsOf<S>>;
