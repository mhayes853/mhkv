import {
  describeUnion,
  describeValues,
  type FieldDescription,
  type FieldKind,
} from 'mhkv-schema';
import type * as z from 'zod/v4/core';

type Description = FieldDescription<z.$ZodType>;

const KINDS: Readonly<Record<string, FieldKind>> = {
  string: 'string',
  template_literal: 'string',
  number: 'number',
  nan: 'number',
  boolean: 'boolean',
  bigint: 'bigint',
};

function describeObject({ shape, catchall }: z.$ZodObjectDef): Description {
  // An object that keeps fields its schema does not name has keys that cannot be known.
  const isLoose = catchall !== undefined && catchall._zod.def.type !== 'never';
  return { kind: 'json', fields: isLoose ? undefined : shape };
}

function describeType(schema: z.$ZodType): Description {
  const { def } = (schema as z.$ZodTypes)._zod;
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
      return { acceptsNull: true };
    case 'undefined':
      return { acceptsUndefined: true };
    case 'literal':
    case 'enum':
      return describeValues(schema._zod.values ?? []);
    case 'union':
      return describeUnion(def.options.map(describeType));
    case 'custom':
      return { kind: schema._zod.bag['Class'] === Uint8Array ? 'bytes' : 'json' };
    case 'object':
      return describeObject(def);
    default:
      return { kind: KINDS[def.type] ?? 'json' };
  }
}

export function describe(schema: z.$ZodType): Description {
  return { ...describeType(schema), isOptional: schema._zod.optin !== undefined };
}
