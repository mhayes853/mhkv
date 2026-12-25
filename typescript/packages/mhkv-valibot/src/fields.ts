import {
  createFieldsKey,
  type FieldDescription,
  type FieldKey,
  type FieldKind,
  type FieldSchemaAdapter,
  type FieldsKeyOptions,
  type FieldStorage,
  type IsStorable,
  type MMKVFieldsKey,
} from 'mhkv-core';
import * as v from 'valibot';

type Schema = v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>;

/** What `v.object()` and `v.strictObject()` make, alone or with validations piped after them. */
export type ObjectSchema = Schema & {
  readonly type: 'object' | 'strict_object';
  readonly entries: v.ObjectEntries;
};

// MARK: - Types

/** Steps of a pipe that leave an object as it is. */
type HarmlessStep = { readonly kind: 'validation' | 'metadata' } | { readonly type: 'brand' | 'flavor' | 'readonly' };

type IsTransformed<S> = S extends { readonly pipe: readonly [unknown, ...infer Steps] }
  ? [Exclude<Steps[number], HarmlessStep>] extends [never]
    ? false
    : true
  : false;

/** The entries of an object that is spread over keys, and `never` for a field that has one key. */
type EntriesOf<S, Input> = undefined extends Input
  ? null extends Input
    ? never
    : EntriesOfObject<S>
  : EntriesOfObject<S>;

type EntriesOfObject<S> =
  IsTransformed<S> extends true
    ? never
    : S extends { readonly wrapped: infer Inner }
      ? EntriesOfObject<Inner>
      : S extends ObjectSchema
        ? S['entries']
        : never;

// As part of an object, since only there is a field with `v.exactOptional()` optional.
type InputOf<E, K extends keyof E> = E extends v.ObjectEntries
  ? v.InferInput<v.ObjectSchema<E, undefined>> extends infer Input
    ? K extends keyof Input
      ? Input[K]
      : never
    : never
  : never;

type OutputOf<E, K extends keyof E> = E extends v.ObjectEntries
  ? v.InferOutput<v.ObjectSchema<E, undefined>> extends infer Output
    ? K extends keyof Output
      ? Output[K]
      : never
    : never
  : never;

/** The keys of an object's fields, nested as the object is. */
export type ValibotFieldKeys<E> = {
  readonly [K in keyof E & string]: [EntriesOf<E[K], InputOf<E, K>>] extends [never]
    ? FieldKey<InputOf<E, K>, OutputOf<E, K>>
    : ValibotFieldKeys<EntriesOf<E[K], InputOf<E, K>>>;
};

/** The storage of fields that are not to be stored in the way their type is by default. */
export type ValibotFieldStorage<E> = {
  readonly [K in keyof E & string]?: [EntriesOf<E[K], InputOf<E, K>>] extends [never]
    ? FieldStorage<InputOf<E, K>>
    : ValibotFieldStorage<EntriesOf<E[K], InputOf<E, K>>>;
};

type NeedsEncode<E, K extends keyof E> = [EntriesOf<E[K], InputOf<E, K>>] extends [never]
  ? [OutputOf<E, K>] extends [InputOf<E, K>]
    ? false
    : true
  : AnyNeedsEncode<EntriesOf<E[K], InputOf<E, K>>>;

type AnyNeedsEncode<E> = true extends { [K in keyof E]: NeedsEncode<E, K> }[keyof E] ? true : false;

/** A missing value is never encoded, nor is `null` when that is how the field is missing. */
type Encodable<Input, Output> = Exclude<Output, undefined | (null extends Input ? null : never)>;

type FieldEncode<E, K extends keyof E> = [EntriesOf<E[K], InputOf<E, K>>] extends [never]
  ? (value: Encodable<InputOf<E, K>, OutputOf<E, K>>) => InputOf<E, K>
  : ValibotFieldEncode<EntriesOf<E[K], InputOf<E, K>>>;

/**
 * Turns the output of a field's schema back into its input. It is required for each field whose
 * output is not a valid input.
 */
export type ValibotFieldEncode<E> = {
  readonly [K in keyof E & string as NeedsEncode<E, K> extends true ? K : never]: FieldEncode<E, K>;
} & {
  readonly [K in keyof E & string as NeedsEncode<E, K> extends true ? never : K]?: FieldEncode<E, K>;
};

export type ValibotFieldsOptions<S extends ObjectSchema> = FieldsKeyOptions & {
  readonly storage?: ValibotFieldStorage<S['entries']>;
} & (AnyNeedsEncode<S['entries']> extends true
    ? { readonly encode: ValibotFieldEncode<S['entries']> }
    : { readonly encode?: ValibotFieldEncode<S['entries']> });

type OptionsArgument<Options> = {} extends Options ? [options?: Options] : [options: Options];

/** An object schema whose fields can all be stored, and that has no transform of its own. */
type Storable<S extends ObjectSchema> =
  IsTransformed<S> extends true
    ? never
    : IsStorable<v.InferInput<S>> extends true
      ? unknown
      : never;

// MARK: - Describing Schemas

type AnySchema = Schema & {
  readonly wrapped: Schema;
  readonly pipe?: readonly { readonly kind: string; readonly type: string }[];
  readonly fallback?: unknown;
  readonly options: readonly Schema[];
  readonly literal: unknown;
  readonly class: unknown;
  readonly entries: Readonly<Record<string, Schema>>;
};

type Description = FieldDescription<Schema>;

const KINDS: Readonly<Record<string, FieldKind>> = {
  string: 'string',
  number: 'number',
  nan: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
};

/** The one kind that all of `kinds` are, or JSON, which can tell them apart. */
function commonKind(kinds: readonly (FieldKind | undefined)[]): FieldKind {
  const [first] = kinds;
  return first !== undefined && kinds.every((kind) => kind === first) ? first : 'json';
}

function describeType(schema: AnySchema): Description {
  const { type } = schema;
  switch (type) {
    case 'optional':
    case 'nullish':
    case 'undefinedable':
    case 'exact_optional':
    case 'nullable':
    case 'non_optional':
    case 'non_nullable':
    case 'non_nullish': {
      const inner = describe(schema.wrapped);
      switch (type) {
        case 'optional':
          return { ...inner, isOptional: true, acceptsUndefined: true };
        case 'nullish':
          return { ...inner, isOptional: true, acceptsUndefined: true, acceptsNull: true };
        case 'undefinedable':
          return { ...inner, isOptional: false, acceptsUndefined: true };
        case 'exact_optional':
          return { ...inner, isOptional: true };
        case 'nullable':
          return { ...inner, isOptional: false, acceptsNull: true };
        case 'non_optional':
          return { ...inner, isOptional: false, acceptsUndefined: false };
        case 'non_nullable':
          return { ...inner, isOptional: false, acceptsNull: false };
        default:
          return { ...inner, isOptional: false, acceptsNull: false, acceptsUndefined: false };
      }
    }
    case 'null':
      return { kind: 'json', acceptsNull: true };
    case 'undefined':
    case 'void':
      return { kind: 'json', acceptsUndefined: true };
    case 'literal':
      return { kind: KINDS[typeof schema.literal] ?? 'json' };
    case 'picklist':
    case 'enum':
      return { kind: commonKind(schema.options.map((option) => KINDS[typeof option])) };
    case 'union': {
      const options = schema.options.map(describe);
      const present = schema.options.flatMap((option, index) =>
        ['null', 'undefined', 'void'].includes(option.type) ? [] : [options[index]?.kind],
      );
      return {
        acceptsNull: options.some((option) => option.acceptsNull),
        acceptsUndefined: options.some((option) => option.acceptsUndefined),
        kind: commonKind(present),
      };
    }
    case 'instance':
      return { kind: schema.class === Uint8Array ? 'bytes' : 'json' };
    case 'object':
    case 'strict_object':
      return { kind: 'json', fields: schema.entries };
    default:
      return { kind: KINDS[type] ?? 'json' };
  }
}

function describe(base: Schema): Description {
  const schema = base as AnySchema;
  let description = describeType(schema);
  const isTransformed = schema.pipe
    ?.slice(1)
    .some(
      ({ kind, type }) =>
        kind !== 'validation' && kind !== 'metadata' && !['brand', 'flavor', 'readonly'].includes(type),
    );
  // The store holds the input of a transform, whose fields are not those of its output.
  if (isTransformed) description = { ...description, fields: undefined };
  return schema.fallback === undefined ? description : { ...description, isOptional: true };
}

type Encoders = { readonly [field: string]: Encoders | ((value: unknown) => unknown) | undefined };

function encodeFields(
  schema: Schema,
  value: Readonly<Record<string, unknown>>,
  encoders: Encoders | undefined,
): unknown {
  const { fields } = describe(schema);
  if (encoders === undefined || fields === undefined) return value;
  const encoded: Record<string, unknown> = { ...value };
  for (const [name, field] of Object.entries(fields)) {
    const encode = encoders[name];
    const output = value[name];
    if (encode === undefined || output === undefined) continue;
    if (output === null && describe(field).acceptsNull) continue;
    encoded[name] =
      typeof encode === 'function'
        ? encode(output)
        : encodeFields(field, output as Record<string, unknown>, encode);
  }
  return encoded;
}

const adapterFor = (encoders: Encoders | undefined): FieldSchemaAdapter<Schema> => ({
  describe,
  object: (fields) => v.object(fields),
  coding(schema, path) {
    let found = encoders;
    for (const name of path) found = found?.[name] as Encoders | undefined;
    // What is encoded is not checked here, since the key decodes it before it stores it.
    return { encode: (value) => encodeFields(schema, value, found), decode: v.parser(schema) };
  },
});

// MARK: - Making Keys

/**
 * A key for an object that is stored with a key for each of its fields, which a Valibot schema names
 * and checks.
 *
 * ```ts
 * const settings = valibotFields('settings', v.object({ fontSize: v.number(), sync: v.object({ on: v.boolean() }) }));
 * store.set(settings, { fontSize: 14, sync: { on: true } }); // settings.fontSize, settings.sync.on
 * store.get(settings.fields.sync.on);
 * ```
 *
 * Strings, numbers, booleans, `bigint`s and bytes are stored in the store's own types, and anything
 * else as JSON. An object with none of its keys in the store is missing.
 *
 * Valibot schemas only run one way, so `encode` has a function for each field with a transform, that
 * turns its output back into its input. The types require it when an output is not a valid input.
 */
export function valibotFields<S extends ObjectSchema>(
  prefix: string,
  schema: S & Storable<S>,
  options: ValibotFieldsOptions<S> & { readonly default: v.InferOutput<S> },
): MMKVFieldsKey<v.InferOutput<S>, true, ValibotFieldKeys<S['entries']>>;
export function valibotFields<S extends ObjectSchema>(
  prefix: string,
  schema: S & Storable<S>,
  ...options: OptionsArgument<ValibotFieldsOptions<S>>
): MMKVFieldsKey<v.InferOutput<S>, false, ValibotFieldKeys<S['entries']>>;
export function valibotFields(
  prefix: string,
  schema: Schema,
  options?: FieldsKeyOptions & {
    readonly default?: unknown;
    readonly storage?: unknown;
    readonly encode?: unknown;
  },
): MMKVFieldsKey<any, any, any> {
  return createFieldsKey(prefix, schema, adapterFor(options?.encode as Encoders | undefined), options);
}
