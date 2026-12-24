# mhkv-zod

[Zod](https://zod.dev) schemas as typed keys for [mhkv](https://github.com/mhayes853/mhkv). A key
made here is an ordinary [`mhkv-core`](../mhkv-core) key, so it works with a store from any backend,
and with `get`, `set`, `update`, `subscribeValue`, `values()` and `useMMKVKey`.

It needs `zod` 4.1.1 or later, and takes the schemas of `zod/mini` as well.

```ts
import { Key, Mode, open } from 'node-mhkv'; // Or 'react-native-mhkv'.
import { zodKey } from 'mhkv-zod';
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

## When a value does not fit

- The schema checks a value before it is written. An invalid one throws a `KeyCodingError`, and
  nothing is stored.
- A stored value that is not valid throws a `KeyCodingError` when it is read. The key's default
  stands in only for a missing value. Use Zod's `.catch()` for a fallback inside the schema.
- `error.cause` is the `z.ZodError`, or the `z.core.$ZodError` for a schema of `zod/mini`.
- A one-way `.transform()` makes every write throw, since Zod cannot undo it. So does asynchronous
  validation, since reads and writes are synchronous.

`zodCoding(schema)` gives the `encode` and `decode` pair alone, for `Key.coded` and `Key.json`.
