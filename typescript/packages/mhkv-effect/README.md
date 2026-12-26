# mhkv-effect

[Effect](https://effect.website) schemas as typed keys, and stores as scoped services, for
[mhkv](https://github.com/mhayes853/mhkv). It works with a store from any backend, and needs `effect`
4.1 or later.

```ts
import { Context, Effect, Layer, Option, Schema } from 'effect';
import * as mhkv from 'node-mhkv'; // Or 'react-native-mhkv'.
import * as Mhkv from 'mhkv-effect';

class Session extends Schema.Class<Session>('Session')({
  user: Schema.String,
  at: Schema.Date,
}) {}

const sessionKey = Mhkv.schemaKey('session', Session);

class Preferences extends Context.Service<Preferences, Mhkv.EffectStore>()('app/Preferences') {}

const PreferencesLive = Layer.effect(
  Preferences,
  Mhkv.open(mhkv, { directory: '/var/lib/app/mmkv', mode: mhkv.Mode.SINGLE_PROCESS }),
);

const program = Effect.gen(function* () {
  const preferences = yield* Preferences;
  yield* preferences.set(sessionKey, new Session({ user: 'blob', at: new Date() }));
  const session = yield* preferences.get(sessionKey); // Option<Session>
}).pipe(Effect.provide(PreferencesLive)); // Closes the store.
```

## Keys

`schemaKey(target, schema, { default })` makes an ordinary [`mhkv-core`](../mhkv-core) key. It does
not need Effect to be read, so a React component can use the same key with `useMMKVKey`.

- With a name, it stores JSON in the form `Schema.toCodecJson` derives, so a `Date`, a `Map` or a
  class needs nothing more.
- With a plain key, such as `Key.string('theme')`, it stores the schema's encoded form in that key's
  own type, which `store.getString('theme')` or Swift can read.
- The schema cannot need services, and has to decode and encode synchronously.

### A key for each field

`schemaFields(prefix, schema)` stores a struct or a class with a key for each of its fields, in the
store's own types, so that Swift, or code that reads one key at a time, can use them:

```ts
class Settings extends Schema.Class<Settings>('Settings')({
  theme: Schema.optionalKey(Schema.Literals(['light', 'dark'])),
  sync: Schema.Struct({ isEnabled: Schema.Boolean, at: Schema.Date }),
}) {}
const settings = Mhkv.schemaFields('settings', Settings);

const enable = Effect.gen(function* () {
  const preferences = yield* Preferences;
  yield* preferences.set(settings, new Settings({ sync: { isEnabled: false, at: new Date() } }));
  // settings.sync.isEnabled = false, settings.sync.at = "2026-12-24T00:00:00.000Z"
  yield* preferences.set(settings.fields.sync.isEnabled, true);
});
```

See [One object over several keys](../../README.md#one-object-over-several-keys) for how each field is
stored, and what happens when some are missing. `default`, `separator` and `storage` are options of
`schemaFields`.

- A field whose encoded type the store does not have, such as a `Date`, is stored as the string that
  `Schema.toCodecJson` gives for it, or else as JSON.
- Fields renamed with `Schema.encodeKeys` are stored under their encoded names. Any other
  transformation of an object as a whole throws a `TypeError`.
- An object that contains itself needs `Schema.suspend()` where it does, which is stored as JSON.

### Failures

Outside of an `EffectStore`, a value the schema turns away throws a `KeyCodingError`.

## Stores

`open(client, options)` opens a store and closes it with its scope. `fromStore(store)` wraps one that
is already open, and leaves closing it to you. An `EffectStore` has `get`, `set`, `update`, `has`,
`remove`, `withExclusiveLock`, `changes` and `values(key)`, and the `MMKVStore` itself as `store`.

- A missing key is `Option.none()`, or the default of a key that has one.
- `update` and `withExclusiveLock` take a plain function and not an effect, because the lock belongs
  to a thread. What it throws is a defect.
- `changes` and `values(key)` are streams that end when the store is closed, and give up their
  subscription when they are interrupted. A value that cannot be decoded ends `values(key)`.

| Failure | Tag | When |
|---|---|---|
| `OpenError` | `MhkvOpenError` | The store could not be opened. `code` is that of the `MMKVError`. |
| `WriteRejected` | `MhkvWriteRejected` | The store turned a write away, where `MMKVStore` returns `false`. |
| `CodingError` | `MhkvCodingError` | A value was not encoded or decoded. `cause` is the `SchemaError`. |
| `LockUnavailable` | `MhkvLockUnavailable` | No lock was taken, as the store is closed or suspended. |

`CodingError` is part of an effect's type only for a key that has a coding.

## KeyValueStore

`mhkv-effect/KeyValueStore` lets a store back Effect's own `KeyValueStore`, and what is built on it.
It has an entry point of its own because Effect marks that module unstable.

```ts
import { KeyValueStore } from 'effect/persistence';
import { toKeyValueStore } from 'mhkv-effect/KeyValueStore';

const KeyValueStoreLive = Layer.effect(
  KeyValueStore.KeyValueStore,
  Effect.map(Mhkv.open(mhkv, options), ({ store }) => toKeyValueStore(store)),
);
```
