# mhkv-zod

[Zod](https://zod.dev) schemas as typed keys for [mhkv](https://github.com/mhayes853/mhkv). A key
made here is an ordinary [`mhkv-core`](../mhkv-core) key, so it works with a store from any backend,
and with `get`, `set`, `update`, `subscribeValue`, `values()` and `useMMKVKey`.

It needs `zod` 4.1.1 or later, and takes the schemas of `zod/mini` as well.

```ts
import { Key, Mode, open } from 'node-mhkv'; // Or 'react-native-mhkv'.
import { zodFields, zodKey } from 'mhkv-zod';
import * as z from 'zod';

const epochDate = z.codec(z.number(), z.date(), {
  decode: (ms) => new Date(ms),
  encode: (date) => date.getTime(),
});

const settingsKey = zodKey(
  'settings',
  z.object({
    fontSize: z.number().min(1).default(14), // Fills in a value stored before the field existed.
    openedAt: epochDate,
  }),
  { default: { fontSize: 14, openedAt: new Date(0) } },
);
const themeKey = zodKey(Key.string('theme'), z.enum(['light', 'dark']));

using store = open({ directory: '/var/lib/app/mmkv', mode: Mode.SINGLE_PROCESS });
store.set(settingsKey, { fontSize: 16, openedAt: new Date() });
store.get(themeKey); // 'light' | 'dark' | undefined
```

## What is stored

The store holds the schema's **input**, `z.input<typeof schema>`:

- With a name, as JSON. A schema whose input JSON cannot hold, such as `z.date()` or `z.map()`, does
  not compile. Use a [codec](https://zod.dev/codecs) for it. A `z.unknown()` is taken as it is.
- With a plain key, in that key's own type, so `themeKey` above stores `dark` and not `"dark"`, and
  `store.getString('theme')` or Swift can read it.

## A key for each field

`zodFields` stores an object with a key for each of its fields, in the store's own types, so that
Swift, or code that reads one key at a time, can use them:

```ts
const settings = zodFields(
  'settings',
  z.object({
    theme: z.enum(['light', 'dark']).optional(),
    openedAt: epochDate,
    sync: z.object({ isEnabled: z.boolean() }),
  }),
);
store.set(settings, { openedAt: new Date(), sync: { isEnabled: true } });
// settings.openedAt = 1766534400000, settings.sync.isEnabled = true
store.set(settings.fields.theme, 'dark');
```

See [One object over several keys](../../README.md#one-object-over-several-keys) for how each field is
stored, and what happens when some are missing. `default`, `separator` and `storage` are options of
`zodFields`.

- The keys have to be known, so a `z.looseObject()` or a `z.record()` can only be a field, which is
  stored as JSON. So is a field whose object goes through a codec or a `.pipe()`.
- An object that contains itself needs `z.lazy()` where it does, which is stored as JSON.

## When a value does not fit

- The schema checks a value before it is written. An invalid one throws a `KeyCodingError`, and
  nothing is stored.
- A stored value that is not valid throws a `KeyCodingError` when it is read. The key's default
  stands in only for a missing value. Use Zod's `.catch()` for a fallback inside the schema.
- `error.cause` is the `z.ZodError`, or the `z.core.$ZodError` for a schema of `zod/mini`.
- A one-way `.transform()` makes every write throw, since Zod cannot undo it. So does asynchronous
  validation, since reads and writes are synchronous.

`zodCoding(schema)` gives the `encode` and `decode` pair alone, for `createValueKey`, `Key.coded` and
`Key.json`.
