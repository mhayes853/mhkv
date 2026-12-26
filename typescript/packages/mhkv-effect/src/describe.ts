import { Schema, type SchemaAST } from 'effect';
import {
  describeUnion,
  describeValues,
  distinguishesNull,
  type FieldDescription,
} from 'mhkv-schema';
import type { KeySchema } from './keys.js';
import { objectFields } from './object-fields.js';

function isBytes(ast: SchemaAST.AST): boolean {
  const accepts = Schema.is(Schema.make<Schema.Unknown>(ast as never));
  return accepts(new Uint8Array()) && !accepts(new Date()) && !accepts({});
}

/** Describes what values of `ast` are, as JSON if the store has no type for them. */
function describeAST(ast: SchemaAST.AST): FieldDescription<never> {
  switch (ast._tag) {
    case 'Null':
      return { acceptsNull: true };
    case 'Undefined':
    case 'Void':
      return { acceptsUndefined: true };
    case 'String':
    case 'TemplateLiteral':
      return { kind: 'string' };
    case 'Number':
      return { kind: 'number' };
    case 'Boolean':
      return { kind: 'boolean' };
    case 'BigInt':
      return { kind: 'bigint' };
    case 'Literal':
      return describeValues([ast.literal]);
    case 'Enum':
      return describeValues(ast.enums.map(([, value]) => value));
    case 'Union':
      return describeUnion(ast.types.map(describeAST));
    case 'Declaration':
      return { kind: isBytes(ast) ? 'bytes' : 'json' };
    default:
      return { kind: 'json' };
  }
}

export function describe(schema: KeySchema): FieldDescription<KeySchema> {
  const encoded = Schema.toEncoded(schema);
  const description: FieldDescription<KeySchema> = {
    ...describeAST(encoded.ast),
    isOptional: encoded.ast.context?.isOptional === true,
  };
  if (distinguishesNull(description)) return { ...description, coding: jsonCoding(encoded).coding };
  if (description.kind !== 'json') return description;
  return { ...description, ...jsonCoding(encoded), ...objectFields(schema) };
}

/** The coding to what JSON can hold, and the kind of that, which is a string for a `Date`. */
function jsonCoding(encoded: Schema.Top): Pick<FieldDescription<KeySchema>, 'kind' | 'coding'> {
  const json = Schema.toCodecJson(encoded) as unknown as KeySchema;
  return {
    kind: describeAST(Schema.toEncoded(json).ast).kind,
    coding: { encode: Schema.encodeUnknownSync(json), decode: Schema.decodeUnknownSync(json) },
  };
}
