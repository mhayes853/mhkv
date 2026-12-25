import { Schema, type SchemaAST } from 'effect';
import type { KeySchema } from './keys.js';

/** The fields of a struct or a class, and the names that they are encoded with. */
export interface ObjectFields {
  readonly fields: Readonly<Record<string, KeySchema>>;
  readonly encodedNames: Readonly<Record<string, string>>;
}

type AnySchema = KeySchema & {
  readonly fields?: Readonly<Record<string, KeySchema>>;
  readonly schema?: KeySchema;
  readonly members?: readonly KeySchema[];
  readonly from?: KeySchema;
  readonly to?: KeySchema;
};

/** Finds the fields of the struct or class inside of `schema`, if there is one. */
export function objectFields(schema: KeySchema): ObjectFields | undefined {
  const { fields, schema: wrapped, members, from, to } = schema as AnySchema;
  if (fields) return { fields, encodedNames: mapValues(fields, (_, name) => name) };
  if (wrapped) return objectFields(wrapped);
  if (members) return onlyObject(members);
  return from && to && renamedFields(schema, from, to);
}

function onlyObject(members: readonly KeySchema[]): ObjectFields | undefined {
  const present = members.filter(({ ast }) => ast._tag !== 'Null' && ast._tag !== 'Undefined');
  return present.length === 1 && present[0] ? objectFields(present[0]) : undefined;
}

function renamedFields(
  schema: KeySchema,
  from: KeySchema,
  to: KeySchema,
): ObjectFields | undefined {
  const encoded = objectFields(from);
  const decoded = objectFields(to);
  if (!encoded || !decoded) return undefined;

  const names = Object.values(decoded.encodedNames);
  const renamed = renaming(schema, names, Object.keys(encoded.fields));
  if (!renamed) {
    throw new TypeError(
      'A schema that transforms an object as a whole has no field to store under each key. Only a transformation that renames fields, such as Schema.encodeKeys, can be spread over keys.',
    );
  }
  return {
    fields: decoded.fields,
    encodedNames: mapValues(decoded.encodedNames, (name) => renamed[name] ?? name),
  };
}

/**
 * What the outermost transformation of `schema` renames each of `names` to when it encodes them, if
 * renaming is all that it does. It is run on a mark for each field, to see where each comes out:
 * every mark has to, once, and nothing else may.
 */
function renaming(
  schema: KeySchema,
  names: readonly string[],
  encodedAs: readonly string[],
): Readonly<Record<string, string>> | undefined {
  const marks = Object.fromEntries(names.map((name) => [name, { name }]));
  const nameOf = new Map<unknown, string>(names.map((name) => [marks[name], name]));
  const encoded = Object.entries(encodeMarks(schema, marks, encodedAs));

  const renamed = Object.fromEntries(
    encoded.flatMap(([encodedName, mark]) => {
      const name = nameOf.get(mark);
      return name === undefined ? [] : [[name, encodedName]];
    }),
  );
  const isRenaming =
    encoded.length === names.length && Object.keys(renamed).length === names.length;
  return isRenaming ? renamed : undefined;
}

function encodeMarks(
  schema: KeySchema,
  marks: Readonly<Record<string, unknown>>,
  encodedAs: readonly string[],
): Readonly<Record<string, unknown>> {
  const link: SchemaAST.Link | undefined = schema.ast.encoding?.at(-1);
  if (!link) return {};
  const transformation = Schema.decodeTo(
    structOfUnknown(Object.keys(marks)),
    link.transformation as never,
  );
  const markSchema = structOfUnknown(encodedAs).pipe(transformation) as unknown as KeySchema;
  try {
    return Schema.encodeUnknownSync(markSchema)(marks) as Record<string, unknown>;
  } catch {
    // It looked into a field, so it does more than to rename it.
    return {};
  }
}

const structOfUnknown = (names: readonly string[]) =>
  Schema.Struct(
    Object.fromEntries(names.map((name) => [name, Schema.optionalKey(Schema.Unknown)])),
  );

function mapValues<A, B>(
  record: Readonly<Record<string, A>>,
  transform: (value: A, name: string) => B,
): Record<string, B> {
  return Object.fromEntries(
    Object.entries(record).map(([name, value]) => [name, transform(value, name)]),
  );
}
