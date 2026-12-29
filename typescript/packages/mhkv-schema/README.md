# mhkv-schema

What [`mhkv-zod`](../mhkv-zod), [`mhkv-valibot`](../mhkv-valibot) and [`mhkv-effect`](../mhkv-effect)
share: storing an object with a key for each of its fields, which a schema names and checks.

**An app does not need to install this.** Use the package for your schema library, which brings it
along. It is for writing such a package for another library.

## Supporting a library

`createFieldsKey(prefix, schema, adapter, options)` makes the key, and a `FieldSchemaAdapter` tells it
about the library's schemas:

```ts
import { createFieldsKey, describeUnion, type FieldSchemaAdapter } from 'mhkv-schema';

const adapter: FieldSchemaAdapter<AnySchema> = {
  // What a field is, such as { kind: 'string', isOptional: true }, and the fields of an object.
  describe: (schema) => ({ ... }),
  // An object schema with these fields. A field with a key of its own is read as an object of one.
  object: (fields) => library.object(fields),
  // Encodes and decodes the values of an object schema.
  coding: (schema) => ({
    encode: (value) => library.encode(schema, value),
    decode: (stored) => library.parse(schema, stored),
  }),
};
```

- `describeUnion` and `describeValues` describe a union from its members, and an enum or a literal from
  its values.
- `ObjectShape` and `ValueShape` say in types what `describe` says at run time. `FieldKeys`,
  `FieldStorage` and `IsStorable` work out the keys, the `storage` option and what can be stored from
  them. `ZodShape` in `mhkv-zod` is the shortest example.
- For a key that holds a whole value, use `createValueKey` of [`mhkv-core`](../mhkv-core).
- Export the types `MMKVKey` and `MMKVFieldsKey` from your package. An app that exports a key needs a
  name for its type, and may not be able to import this package.
- In this repository, `testFieldsAdapter` of
  [`test-support/fields-adapter.ts`](../../test-support/fields-adapter.ts) tests what every adapter
  has to do. It is given a key for one object.

See [One object over several keys](../../README.md#one-object-over-several-keys) for how each field is
stored.
