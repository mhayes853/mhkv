import {
  createFieldsKey,
  type FieldDescription,
  type FieldKey,
  type FieldKind,
  type FieldSchemaAdapter,
  type FieldsKeyOptions,
  type FieldStorage,
  type MMKVFieldsKey,
} from 'mhkv-core';
import { Schema, SchemaAST } from 'effect';
import type { KeySchema } from './index.js';

// MARK: - Types

/**
 * The fields of a struct or a class that is spread over keys, and `never` for a field that has one
 * key. A `decodeTo` is taken to be a renaming, which is checked when the key is made.
 */
type FieldsOf<S, Encoded> = undefined extends Encoded
  ? null extends Encoded
    ? never
    : FieldsOfObject<S>
  : FieldsOfObject<S>;

type FieldsOfObject<S> = S extends { readonly fields: infer Fields }
  ? Fields
  : S extends { readonly members: readonly [infer Member, Schema.Null | Schema.Undefined] }
    ? FieldsOfObject<Member>
    : S extends { readonly schema: infer Inner }
      ? FieldsOfObject<Inner>
      : S extends { readonly from: unknown; readonly to: infer To }
        ? FieldsOfObject<To>
        : never;

// As part of a struct, since only there is a field with `Schema.optionalKey()` optional.
type EncodedOf<Fields, K extends keyof Fields> = Fields extends Schema.Struct.Fields
  ? Schema.Struct.Encoded<Pick<Fields, K>> extends infer Encoded
    ? K extends keyof Encoded
      ? Encoded[K]
      : never
    : never
  : never;

type TypeOf<Fields, K extends keyof Fields> = Fields extends Schema.Struct.Fields
  ? Schema.Struct.Type<Pick<Fields, K>> extends infer Type
    ? K extends keyof Type
      ? Type[K]
      : never
    : never
  : never;

/** The keys of an object's fields, nested as the object is. */
export type SchemaFieldKeys<Fields> = {
  readonly [K in keyof Fields & string]: [FieldsOf<Fields[K], EncodedOf<Fields, K>>] extends [never]
    ? FieldKey<EncodedOf<Fields, K>, TypeOf<Fields, K>>
    : SchemaFieldKeys<FieldsOf<Fields[K], EncodedOf<Fields, K>>>;
};

/** The storage of fields that are not to be stored in the way their type is by default. */
export type SchemaFieldStorage<Fields> = {
  readonly [K in keyof Fields & string]?: [FieldsOf<Fields[K], EncodedOf<Fields, K>>] extends [never]
    ? FieldStorage<EncodedOf<Fields, K>>
    : SchemaFieldStorage<FieldsOf<Fields[K], EncodedOf<Fields, K>>>;
};

export interface SchemaFieldsOptions<S> extends FieldsKeyOptions {
  readonly storage?: SchemaFieldStorage<FieldsOfObject<S>>;
}

/** The schema of an object with known fields. */
type Spreadable<S> = [FieldsOfObject<S>] extends [never] ? never : unknown;

// MARK: - Describing Schemas

type Description = FieldDescription<KeySchema>;

interface ObjectFields {
  readonly fields: Readonly<Record<string, KeySchema>>;
  readonly encodedNames: Readonly<Record<string, string>>;
}

type AnySchema = KeySchema & {
  readonly fields?: Readonly<Record<string, KeySchema>>;
  readonly schema?: KeySchema;
  readonly members?: readonly KeySchema[];
  readonly from?: AnySchema;
  readonly to?: AnySchema;
};

const isNothing = (ast: SchemaAST.AST): boolean =>
  ast._tag === 'Null' || ast._tag === 'Undefined' || ast._tag === 'Void';

/** What `schema` has the fields of, and the names they are encoded with. */
function objectFields(base: KeySchema): ObjectFields | undefined {
  const schema = base as AnySchema;
  if (schema.fields) {
    const names = Object.keys(schema.fields);
    return {
      fields: schema.fields,
      encodedNames: Object.fromEntries(names.map((name) => [name, name])),
    };
  }
  if (schema.members) {
    const present = schema.members.filter((member) => !isNothing(member.ast));
    return present.length === 1 && present[0] ? objectFields(present[0]) : undefined;
  }
  if (schema.schema) return objectFields(schema.schema);
  if (!schema.from || !schema.to) return undefined;

  const decoded = objectFields(schema.to);
  const encoded = objectFields(schema.from);
  if (!decoded || !encoded) return undefined;
  const names = encodedNames(schema, Object.values(decoded.encodedNames), Object.keys(encoded.fields));
  if (!names) {
    throw new TypeError(
      'A schema that transforms an object as a whole has no field to store under each key. Only a transformation that renames fields, such as Schema.encodeKeys, can be spread over keys.',
    );
  }
  return {
    fields: decoded.fields,
    encodedNames: Object.fromEntries(
      Object.entries(decoded.encodedNames).map(([name, inner]) => [name, names.get(inner) ?? inner]),
    ),
  };
}

/**
 * The names that the outermost transformation of `schema` encodes `names` as, if all that it does is
 * to rename them. It is run on a mark for each field, to see where each comes out.
 */
function encodedNames(
  schema: AnySchema,
  names: readonly string[],
  encodedAs: readonly string[],
): ReadonlyMap<string, string> | undefined {
  const link = schema.ast.encoding?.at(-1);
  if (!link || link.transformation._tag !== 'Transformation') return undefined;
  const unknowns = (keys: readonly string[]) =>
    Schema.Struct(Object.fromEntries(keys.map((key) => [key, Schema.optionalKey(Schema.Unknown)])));
  const renaming = unknowns(encodedAs).pipe(
    Schema.decodeTo(unknowns(names), link.transformation as never),
  ) as unknown as KeySchema;
  const marks = new Map(names.map((name) => [name, { name }]));
  let encoded: Record<string, unknown>;
  try {
    encoded = Schema.encodeUnknownSync(renaming)(Object.fromEntries(marks)) as typeof encoded;
  } catch {
    return undefined;
  }
  const found = new Map<string, string>();
  for (const [key, value] of Object.entries(encoded)) {
    const name = (value as { name?: string } | undefined)?.name;
    if (name === undefined || marks.get(name) !== value || found.has(name)) return undefined;
    found.set(name, key);
  }
  return found.size === names.length ? found : undefined;
}

const KINDS: Readonly<Record<string, FieldKind>> = {
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
};

const isBytes = (ast: SchemaAST.AST): boolean => {
  const accepts = Schema.is(Schema.make<Schema.Unknown>(ast as never));
  return accepts(new Uint8Array()) && !accepts(new Date()) && !accepts({});
};

/** The one kind of the store's own types that all the values of `ast` have. */
function plainKind(ast: SchemaAST.AST): FieldKind | undefined {
  const common = (kinds: readonly (FieldKind | undefined)[]) =>
    kinds.every((kind) => kind === kinds[0]) ? kinds[0] : undefined;
  switch (ast._tag) {
    case 'String':
    case 'TemplateLiteral':
      return 'string';
    case 'Number':
      return 'number';
    case 'Boolean':
      return 'boolean';
    case 'BigInt':
      return 'bigint';
    case 'Literal':
      return KINDS[typeof ast.literal];
    case 'Enum':
      return common(ast.enums.map(([, value]) => KINDS[typeof value]));
    case 'Union':
      return common(ast.types.filter((type) => !isNothing(type)).map(plainKind));
    case 'Declaration':
      return isBytes(ast) ? 'bytes' : undefined;
    default:
      return undefined;
  }
}

const unionTypes = (ast: SchemaAST.AST): readonly SchemaAST.AST[] =>
  ast._tag === 'Union' ? ast.types.flatMap(unionTypes) : [ast];

function describe(schema: KeySchema): Description {
  const encoded = Schema.toEncoded(schema);
  const { ast } = encoded;
  const types = unionTypes(ast);
  const isOptional = ast.context?.isOptional === true;
  const acceptsNull = types.some((type) => type._tag === 'Null');
  const acceptsUndefined = types.some((type) => type._tag === 'Undefined' || type._tag === 'Void');
  const isAmbiguous = acceptsNull && (acceptsUndefined || isOptional);
  const base = { isOptional, acceptsNull, acceptsUndefined };

  // JSON has to tell `null` from a missing value.
  const kind = isAmbiguous ? undefined : plainKind(ast);
  if (kind) return { ...base, kind };

  const json = Schema.toCodecJson(encoded) as unknown as KeySchema;
  return {
    ...base,
    ...(isAmbiguous ? undefined : objectFields(schema)),
    // A type such as a `Date` is a string as JSON, which needs no quotes under a key of its own.
    kind: (isAmbiguous ? undefined : plainKind(Schema.toEncoded(json).ast)) ?? 'json',
    coding: { encode: Schema.encodeUnknownSync(json), decode: Schema.decodeUnknownSync(json) },
  };
}

const adapter: FieldSchemaAdapter<KeySchema> = {
  describe,
  object: (fields) => Schema.Struct(fields) as unknown as KeySchema,
  coding: (schema) => ({
    encode: Schema.encodeUnknownSync(schema),
    decode: Schema.decodeUnknownSync(schema),
  }),
};

// MARK: - Making Keys

/**
 * A key for an object that is stored with a key for each of its fields, which an Effect schema names,
 * decodes and encodes.
 *
 * ```ts
 * class Settings extends Schema.Class<Settings>('Settings')({
 *   fontSize: Schema.Number,
 *   sync: Schema.Struct({ on: Schema.Boolean }),
 * }) {}
 * const settings = schemaFields('settings', Settings); // settings.fontSize, settings.sync.on
 * yield* preferences.set(settings.fields.sync.on, true);
 * ```
 *
 * Strings, numbers, booleans, `bigint`s and bytes are stored in the store's own types, a type such as
 * `Schema.Date` as the string JSON has for it, and anything else as JSON. An object with none of its
 * keys in the store is missing.
 */
export function schemaFields<S extends KeySchema>(
  prefix: string,
  schema: S & Spreadable<S>,
  options: SchemaFieldsOptions<S> & { readonly default: S['Type'] },
): MMKVFieldsKey<S['Type'], true, SchemaFieldKeys<FieldsOfObject<S>>>;
export function schemaFields<S extends KeySchema>(
  prefix: string,
  schema: S & Spreadable<S>,
  options?: SchemaFieldsOptions<S>,
): MMKVFieldsKey<S['Type'], false, SchemaFieldKeys<FieldsOfObject<S>>>;
export function schemaFields(
  prefix: string,
  schema: KeySchema,
  options?: FieldsKeyOptions & { readonly default?: unknown; readonly storage?: unknown },
): MMKVFieldsKey<any, any, any> {
  return createFieldsKey(prefix, schema, adapter, options);
}
