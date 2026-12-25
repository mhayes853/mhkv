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
import * as z from 'zod/v4/core';
import { zodCoding } from './coding.js';

// MARK: - Types

type Shape = Readonly<Record<string, z.$ZodType>>;

type WrapperType =
  | 'optional'
  | 'nullable'
  | 'default'
  | 'prefault'
  | 'nonoptional'
  | 'readonly'
  | 'catch';

type Unwrapped<S> = S extends { _zod: { def: { type: WrapperType; innerType: infer Inner } } }
  ? Unwrapped<Inner>
  : S;

/** The shape of an object that is spread over keys, and `never` for a field that has one key. */
type ShapeOf<S, Input> = undefined extends Input
  ? null extends Input
    ? never
    : ShapeOfObject<Unwrapped<S>>
  : ShapeOfObject<Unwrapped<S>>;

type ShapeOfObject<S> = S extends { _zod: { def: { type: 'object'; shape: infer Fields } } }
  ? S extends z.$ZodType
    ? string extends keyof z.input<S>
      ? never
      : Fields
    : never
  : never;

type InputOf<Fields, K extends keyof Fields> = Fields extends z.$ZodShape
  ? z.input<z.$ZodObject<Fields, z.$strip>> extends infer Input
    ? K extends keyof Input
      ? Input[K]
      : never
    : never
  : never;

type OutputOf<Fields, K extends keyof Fields> = Fields extends z.$ZodShape
  ? z.output<z.$ZodObject<Fields, z.$strip>> extends infer Output
    ? K extends keyof Output
      ? Output[K]
      : never
    : never
  : never;

/** The keys of an object's fields, nested as the object is. */
export type ZodFieldKeys<Fields> = {
  readonly [K in keyof Fields & string]: [ShapeOf<Fields[K], InputOf<Fields, K>>] extends [never]
    ? FieldKey<InputOf<Fields, K>, OutputOf<Fields, K>>
    : ZodFieldKeys<ShapeOf<Fields[K], InputOf<Fields, K>>>;
};

/** The storage of fields that are not to be stored in the way their type is by default. */
export type ZodFieldStorage<Fields> = {
  readonly [K in keyof Fields & string]?: [ShapeOf<Fields[K], InputOf<Fields, K>>] extends [never]
    ? FieldStorage<InputOf<Fields, K>>
    : ZodFieldStorage<ShapeOf<Fields[K], InputOf<Fields, K>>>;
};

export interface ZodFieldsOptions<S extends z.$ZodObject> extends FieldsKeyOptions {
  readonly storage?: ZodFieldStorage<S['_zod']['def']['shape']>;
}

/** An object schema whose fields can all be stored. */
type Storable<S extends z.$ZodObject> = string extends keyof z.input<S>
  ? never
  : IsStorable<z.input<S>> extends true
    ? unknown
    : never;

// MARK: - Describing Schemas

type AnyDef = {
  readonly type: string;
  readonly innerType: z.$ZodType;
  readonly in: z.$ZodType;
  readonly options: readonly z.$ZodType[];
  readonly shape: Shape;
  readonly catchall?: z.$ZodType;
};

const KINDS: Readonly<Record<string, FieldKind>> = {
  string: 'string',
  template_literal: 'string',
  number: 'number',
  nan: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
};

type Description = FieldDescription<z.$ZodType>;

/** The one kind that all of `kinds` are, or JSON, which can tell them apart. */
function commonKind(kinds: readonly (FieldKind | undefined)[]): FieldKind {
  const [first] = kinds;
  return first !== undefined && kinds.every((kind) => kind === first) ? first : 'json';
}

function describeValues(values: Iterable<unknown>): Description {
  const all = [...values];
  const present = all.filter((value) => value !== null && value !== undefined);
  return {
    acceptsNull: all.includes(null),
    acceptsUndefined: all.includes(undefined),
    kind: commonKind(present.map((value) => KINDS[typeof value])),
  };
}

function describeType(schema: z.$ZodType): Description {
  const def = schema._zod.def as unknown as AnyDef;
  switch (def.type) {
    case 'nullable':
      return { ...describeType(def.innerType), acceptsNull: true };
    case 'nonoptional':
      return { ...describeType(def.innerType), acceptsUndefined: false };
    case 'optional':
    case 'default':
    case 'prefault':
    case 'readonly':
    case 'catch':
      return describeType(def.innerType);
    case 'pipe':
      // The store holds the input of a pipe or a codec, whose fields are not those of its output.
      return { ...describeType(def.in), fields: undefined };
    case 'null':
    case 'undefined':
      return describeValues([def.type === 'null' ? null : undefined]);
    case 'literal':
    case 'enum':
      return describeValues(schema._zod.values ?? []);
    case 'union': {
      const options = def.options.map(describeType);
      const present = def.options.flatMap((option, index) => {
        const { type } = option._zod.def;
        return type === 'null' || type === 'undefined' ? [] : [options[index]?.kind];
      });
      return {
        acceptsNull: options.some((option) => option.acceptsNull),
        acceptsUndefined: options.some((option) => option.acceptsUndefined),
        kind: commonKind(present),
      };
    }
    case 'custom':
      return { kind: schema._zod.bag['Class'] === Uint8Array ? 'bytes' : 'json' };
    case 'object':
      return {
        kind: 'json',
        // An object that keeps fields its schema does not name has keys that cannot be known.
        fields:
          def.catchall === undefined || def.catchall._zod.def.type === 'never'
            ? def.shape
            : undefined,
      };
    default:
      return { kind: KINDS[def.type] ?? 'json' };
  }
}

const adapterFor = (root: z.$ZodType): FieldSchemaAdapter<z.$ZodType> => ({
  describe: (schema) => ({
    ...describeType(schema),
    isOptional: schema._zod.optin !== undefined,
  }),
  // Cloned from the root, so that a field of a `zod` object throws a `z.ZodError` as the object does.
  object: (shape) => z.util.clone(root, { type: 'object', shape } as unknown as typeof root._zod.def),
  coding: (schema) => zodCoding(schema),
});

// MARK: - Making Keys

/**
 * A key for an object that is stored with a key for each of its fields, which a Zod schema names and
 * checks.
 *
 * ```ts
 * const settings = zodFields('settings', z.object({ fontSize: z.number(), sync: z.object({ on: z.boolean() }) }));
 * store.set(settings, { fontSize: 14, sync: { on: true } }); // settings.fontSize, settings.sync.on
 * store.get(settings.fields.sync.on);
 * ```
 *
 * Strings, numbers, booleans, `bigint`s and bytes are stored in the store's own types, and anything
 * else as JSON. An object with none of its keys in the store is missing.
 */
export function zodFields<S extends z.$ZodObject>(
  prefix: string,
  schema: S & Storable<S>,
  options: ZodFieldsOptions<S> & { readonly default: z.output<S> },
): MMKVFieldsKey<z.output<S>, true, ZodFieldKeys<S['_zod']['def']['shape']>>;
export function zodFields<S extends z.$ZodObject>(
  prefix: string,
  schema: S & Storable<S>,
  options?: ZodFieldsOptions<S>,
): MMKVFieldsKey<z.output<S>, false, ZodFieldKeys<S['_zod']['def']['shape']>>;
export function zodFields(
  prefix: string,
  schema: z.$ZodObject,
  options?: FieldsKeyOptions & { readonly default?: unknown; readonly storage?: unknown },
): MMKVFieldsKey<any, any, any> {
  return createFieldsKey<z.$ZodType>(prefix, schema, adapterFor(schema), options);
}
