# mhkv-valibot

[Valibot](https://valibot.dev) schemas as typed keys for [mhkv](https://github.com/mhayes853/mhkv).
A key made here is an ordinary [`mhkv-core`](../mhkv-core) key, so it works with a store from any
backend, and with `get`, `set`, `update`, `subscribeValue`, `values()` and `useMMKVKey`.

It needs `valibot` 1.0 or later.

```ts
import { Key, Mode, open } from 'node-mhkv'; // Or 'react-native-mhkv'.
import { valibotFields, valibotKey } from 'mhkv-valibot';
import * as v from 'valibot';

const settingsKey = valibotKey(
  'settings',
  v.object({
    fontSize: v.optional(v.number(), 14), // Fills in a value stored before the field existed.
    theme: v.picklist(['light', 'dark']),
  }),
  { default: { fontSize: 14, theme: 'light' } },
);
const nameKey = valibotKey(Key.string('name'), v.pipe(v.string(), v.minLength(1)));

using store = open({ directory: '/var/lib/app/mmkv', mode: Mode.SINGLE_PROCESS });
store.set(nameKey, 'blob');
store.get(settingsKey); // { fontSize: number; theme: 'light' | 'dark' }
```

## Schemas that transform

The store holds the schema's **input**, `v.InferInput<typeof schema>`. Valibot schemas run one way,
so a schema that gives another type needs an `encode` that turns it back, which the types require:

```ts
const Session = v.object({
  user: v.string(),
  at: v.pipe(v.string(), v.isoTimestamp(), v.transform((text) => new Date(text))),
});

const sessionKey = valibotKey('session', Session, {
  encode: (session) => ({ ...session, at: session.at.toISOString() }),
});
```

`encode` can also be `v.parser(OtherSchema)`, with a schema for the other direction.

**A transform between values of one type needs an `encode` too, and the types cannot tell.** Without
one, `v.pipe(v.number(), v.transform((n) => n * 100))` stores 5 and reads 500. One that changes
nothing the second time, such as `v.trim()`, is fine.

## What is stored

- With a name, JSON. A schema whose input JSON cannot hold, such as `v.date()`, does not compile.
- With a plain key, that key's own type, so `nameKey` above stores `blob` and not `"blob"`, and
  `store.getString('name')` or Swift can read it.

## A key for each field

`valibotFields` stores an object with a key for each of its fields, in the store's own types, so that
Swift, or code that reads one key at a time, can use them. `encode` has a function for each field with
a transform:

```ts
const settings = valibotFields(
  'settings',
  v.object({
    theme: v.optional(v.picklist(['light', 'dark'])),
    sync: v.object({
      isEnabled: v.boolean(),
      at: v.pipe(v.string(), v.isoTimestamp(), v.transform((text) => new Date(text))),
    }),
  }),
  { encode: { sync: { at: (date) => date.toISOString() } } },
);
store.set(settings, { sync: { isEnabled: true, at: new Date() } });
// settings.sync.isEnabled = true, settings.sync.at = "2026-12-24T00:00:00.000Z"
store.set(settings.fields.theme, 'dark');
```

See [One object over several keys](../../README.md#one-object-over-several-keys) for how each field is
stored, and what happens when some are missing. `default`, `separator` and `storage` are options of
`valibotFields`.

- The keys have to be known, so a `v.looseObject()` or a `v.record()` can only be a field, which is
  stored as JSON. So is a field whose object is transformed as a whole.
- An object that contains itself needs `v.lazy()` where it does, which is stored as JSON.

## When a value does not fit

- The schema checks what is about to be stored. If it is not valid, the write throws a
  `KeyCodingError`, and nothing is stored.
- A stored value that is not valid throws a `KeyCodingError` when it is read. The key's default
  stands in only for a missing value. Use `v.fallback()` for a fallback inside the schema.
- `error.cause` is the `v.ValiError`.
- Schemas with asynchronous validation do not compile, since reads and writes are synchronous.
