import {
  describeUnion,
  describeValues,
  type FieldDescription,
  type FieldKind,
} from 'mhkv-schema';
import type { Schema } from './schema.js';

type Description = FieldDescription<Schema>;

/** The parts of the schemas that are told apart by their `type` below. */
type AnySchema = Schema & {
  readonly wrapped: Schema;
  readonly options: readonly unknown[];
  readonly literal: unknown;
  readonly class: unknown;
  readonly entries: Readonly<Record<string, Schema>>;
  readonly pipe?: readonly [Schema, ...{ readonly kind: string; readonly type: string }[]];
  readonly fallback?: unknown;
};

const KINDS: Readonly<Record<string, FieldKind>> = {
  string: 'string',
  number: 'number',
  nan: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
};

/** What each schema that wraps another changes about it. */
const WRAPPERS: Readonly<Record<string, Description>> = {
  optional: { isOptional: true, acceptsUndefined: true },
  exact_optional: { isOptional: true },
  undefinedable: { isOptional: false, acceptsUndefined: true },
  nullable: { isOptional: false, acceptsNull: true },
  nullish: { isOptional: true, acceptsUndefined: true, acceptsNull: true },
  non_optional: { isOptional: false, acceptsUndefined: false },
  non_nullable: { isOptional: false, acceptsNull: false },
  non_nullish: { isOptional: false, acceptsUndefined: false, acceptsNull: false },
};

/** Steps of a pipe that give the value they are given. */
const HARMLESS_KINDS = new Set(['validation', 'metadata']);
const HARMLESS_TYPES = new Set(['brand', 'flavor', 'readonly']);

function describeType(schema: AnySchema): Description {
  const wrapper = WRAPPERS[schema.type];
  if (wrapper) return { ...describe(schema.wrapped), ...wrapper };

  switch (schema.type) {
    case 'null':
      return { acceptsNull: true };
    case 'undefined':
    case 'void':
      return { acceptsUndefined: true };
    case 'literal':
      return describeValues([schema.literal]);
    case 'picklist':
    case 'enum':
      return describeValues(schema.options);
    case 'union':
      return describeUnion((schema.options as readonly Schema[]).map(describe));
    case 'instance':
      return { kind: schema.class === Uint8Array ? 'bytes' : 'json' };
    case 'object':
    case 'strict_object':
      return { kind: 'json', fields: schema.entries };
    default:
      return { kind: KINDS[schema.type] ?? 'json' };
  }
}

function hasTransform({ pipe }: AnySchema): boolean {
  const [, ...steps] = pipe ?? [];
  return steps.some(({ kind, type }) => !HARMLESS_KINDS.has(kind) && !HARMLESS_TYPES.has(type));
}

export function describe(base: Schema): Description {
  const schema = base as AnySchema;
  const description = describeType(schema);
  return {
    ...description,
    // The store holds the input of a transform, whose fields are not those of its output.
    fields: hasTransform(schema) ? undefined : description.fields,
    isOptional: description.isOptional || schema.fallback !== undefined,
  };
}
