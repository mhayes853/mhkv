import type { FieldDescription, FieldKind, FieldSchemaAdapter } from '../src/index.js';

/** The least that a schema library has, to test what is the same for all of them. */
export interface TestSchema {
  readonly description: FieldDescription<TestSchema>;
  /** Gives the value that `stored` is read as, or throws. It is not called for a missing one. */
  readonly parse: (stored: unknown) => unknown;
  /** What a missing value is read as. */
  readonly fallback?: unknown;
}

type Check = (value: any) => boolean;

export function value(kind: FieldKind, check: Check = () => true): TestSchema {
  return {
    description: { kind },
    parse(stored) {
      if (stored === null || stored === undefined || !check(stored)) throw new TypeError('not valid');
      return stored;
    },
  };
}

export const number = value('number', (n) => typeof n === 'number');
export const string = value('string', (s) => typeof s === 'string');
export const bigint = value('bigint', (n) => typeof n === 'bigint');
export const json = value('json');

export function optional(schema: TestSchema, fallback?: unknown): TestSchema {
  return { ...schema, description: { ...schema.description, isOptional: true }, fallback };
}

export function nullable(schema: TestSchema): TestSchema {
  return {
    ...schema,
    description: { ...schema.description, acceptsNull: true },
    parse: (stored) => (stored === null ? null : schema.parse(stored)),
  };
}

export function object(
  fields: Readonly<Record<string, TestSchema>>,
  encodedNames?: Readonly<Record<string, string>>,
): TestSchema {
  const parseField = ([name, schema]: [string, TestSchema], stored: Record<string, unknown>) => {
    const field = stored[encodedNames?.[name] ?? name];
    if (field !== undefined) return [[name, schema.parse(field)]];
    if (schema.fallback !== undefined) return [[name, schema.fallback]];
    if (schema.description.isOptional) return [];
    throw new TypeError(`${name} is missing`);
  };
  return {
    description: { kind: 'json', fields, encodedNames },
    parse: (stored) =>
      Object.fromEntries(
        Object.entries(fields).flatMap((field) =>
          parseField(field, stored as Record<string, unknown>),
        ),
      ),
  };
}

/** Renames the fields of an object, and those of the objects in it, to what they are stored as. */
function encode({ description }: TestSchema, output: unknown): unknown {
  const { fields, encodedNames } = description;
  if (!fields || output === null || output === undefined) return output;
  const object = output as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    Object.entries(fields).map(([name, schema]) => [
      encodedNames?.[name] ?? name,
      encode(schema, object[name]),
    ]),
  );
}

export const adapter: FieldSchemaAdapter<TestSchema> = {
  describe: ({ description }) => description,
  object: (fields) => object(fields),
  coding: (schema) => ({
    encode: (output) => encode(schema, output),
    decode: (stored) => schema.parse(stored),
  }),
};
