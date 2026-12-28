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
`remove`, `withExclusiveLock`, the [observation APIs](#observations) and the `MMKVStore` itself as `store`.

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

## Observations

Given an `EffectStore` named `store`, select keys by the names you want in the result.

```ts
import { Result, Stream } from 'effect';
import { Key } from 'mhkv-core';

const locale = Key.string('locale', { default: 'en' });
const keys = { session: sessionKey, locale };
type PreferenceValues = Mhkv.Snapshot<typeof keys>; // { session: Option<Session>, locale: string }

const once = store.snapshot(keys);
const updates = store.snapshots(keys);
const sessions = store.valueResults(sessionKey).pipe(
  Stream.runForEach(Result.match({
    onSuccess: (session) => Effect.log(session),
    onFailure: (error) => Effect.logWarning(error),
  })),
);
```

- `snapshot` reads all selected keys under one lock. It fails with `LockUnavailable` if the store
  is suspended or closed.
- `snapshots` subscribes before reading and delivers one consistent state per relevant batch.
  A slow consumer sees the latest state. A change in a selected object's fields counts, including
  writes by another handle or changes detected from another process.
- A decoding error fails `snapshot`, `snapshots` or `values`. `valueResults` carries each read in a
  `Result` so that a subsequent valid write can recover. Missing values still follow the key's default
  or `Option` rules. Value streams resume after suspension and end on close or interruption.
- Use `store.changes.pipe(Stream.filter((batch) => batch.hasChangeCandidate(sessionKey)))` for the
  full batches affecting one key. `batch.hasChangeCandidatesUnder('settings')` selects a prefix.

### Synchronous atoms

The Atom and Reactivity integrations use separate entry points because Effect marks these APIs unstable.

```ts
import * as MhkvAtom from 'mhkv-effect/Atom';

const localeAtom = MhkvAtom.make(store, locale); // Atom<string>
const preferencesAtom = MhkvAtom.snapshot(store, keys);
```

Read-only atoms subscribe while active in a registry and release the listener on disposal.
Each coded key carries its own `Result`. A bad session leaves the locale readable, and fixing
the session updates the same atom. On close, the values read as missing or defaulted.
Use `store.set` and `store.update` for writes so rejection stays in the effect's error channel.

### Connecting several queries

```ts
import { Atom, Reactivity } from 'effect/reactivity';
import * as MhkvReactivity from 'mhkv-effect/Reactivity';

const connection = MhkvReactivity.connect(store, {
  'account.session': [sessionKey],
  'preferences.locale': [locale],
});

const runtime = Atom.runtime(Layer.effectDiscard(connection));
const preferences = runtime.atom(
  Reactivity.stream(store.snapshot(keys), ['account.session', 'preferences.locale']),
);
const session = runtime.atom(store.get(sessionKey)).pipe(
  Atom.withReactivity(['account.session']),
);
```

Run the connection and queries with the same `Reactivity` service. Outside an Atom runtime,
provide `Reactivity.layer` around the whole scoped program. One listener invalidates all matching
topics together for each batch, so a query matching both runs once. Closing the store invalidates
all mapped topics. The connection releases the subscription when its scope closes.

For dynamic topics or record IDs, pass a synchronous selector such as
`MhkvReactivity.connect(store, batch => batch.hasChangeCandidate('users.42') ? { users: [42] } : [])`.
It receives whole-store batches too. A selector must not throw. Only the application should augment
Effect's `Reactivity.Keys` registry.

### One query over several inputs

Use `MhkvReactivity.stream` when a new input should interrupt unfinished work. It observes
its selection directly, so you can use it without `connect`. Additional topics can refresh the
same query, for example after a server mutation.

```ts
const dashboard = MhkvReactivity.stream(
  store,
  keys,
  ({ session, locale }) => Effect.all({
    profile: loadProfile(session, locale),
    permissions: loadPermissions(session),
  }, { concurrency: 'unbounded' }),
  { reactivityKeys: ['server.profile'] },
);

const dashboardAtom = runtime.atom(dashboard);
```

Each run takes a fresh snapshot, releases the store lock, then starts the effect in its own scope.
A new trigger interrupts the previous run. A failed decode or query ends the stream, as does store
closure. To combine independent streams instead, `Stream.zipLatestAll` emits their latest results
as each finishes, which can mix results from different refreshes.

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
