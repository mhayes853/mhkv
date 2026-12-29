# mhkv-zustand

Use Zustand 5 with [Node](../node-mhkv) or [React Native](../react-native-mhkv).
Both integrations work without React.

- `createMMKVStore` exposes individual typed MMKV keys as a live vanilla Zustand store.
- `createMMKVStorage` saves a slice of an existing Zustand store as one JSON entry
  with Zustand's [persist middleware](https://zustand.docs.pmnd.rs/reference/middlewares/persist).

```sh
npm install mhkv-zustand zustand mhkv-core
```

## Follow typed MMKV keys

```ts
import { Key } from 'mhkv-core';
import { createMMKVStore } from 'mhkv-zustand';

// store is an MMKVStore opened with your backend.
const preferences = createMMKVStore({
  theme: Key.string('ui.theme', { default: 'light' }),
  volume: Key.double('volume', { default: 1 }),
  nickname: Key.string('name'),
}, store, {
  onWriteRejected: (key) => console.warn('Could not save', key),
});

const stop = preferences.subscribe((next, previous) => {
  if (next.theme !== previous.theme) console.log(next.theme);
});

const accepted = preferences.setState({ theme: 'dark', nickname: 'Ada' });
preferences.setState((s) => ({ volume: s.volume + 0.1 }));
store.setString('ui.theme', 'system');
preferences.getState().theme; // 'system'
stop();
```

The selection subscribes once at creation. Each relevant MMKV change batch,
including changes through another handle, refreshes the snapshot under one lock.
A key can span multiple fields. Each physical key can belong to only one selected
property. Treat snapshots and their contents as immutable. Expiry alone produces
no notification, so expired values disappear on the next relevant refresh.

In React, create the store outside render and use Zustand's own selectors.

```tsx
import { useStore } from 'zustand';

function Theme() {
  const theme = useStore(preferences, (s) => s.theme);
  return <span>{theme}</span>;
}
```

`getState()` stays current even without subscribers. Call `preferences.dispose()`
when finished, or use a `using` declaration for a scoped lifetime. Disposal
detaches the MMKV listener, retains the last snapshot and makes writes return
`false`. The caller owns the underlying MMKV store.

### Updates, removal and replacement

```ts
preferences.setState({ theme: undefined }); // Removes ui.theme. Reads return 'light'.
preferences.setState({ theme: 'light' });   // Persists 'light' even if the default changes.
preferences.setState({ nickname: undefined }); // Reads return undefined.

preferences.setState({ theme: 'dark', volume: 0.5, nickname: undefined }, true);
preferences.setState(preferences.getInitialState(), true);
```

A patch leaves omitted properties alone. With `replace: true`, supply every
selected property, including those without defaults. Other MMKV entries are
untouched. Restoring the initial snapshot writes the values seen at creation,
including any defaults. Use `undefined` to remove a stored value, even for a
coded key. A key that accepts `null` can still store it.

### Write results

- `setState` returns `true` if every operation succeeded, including an empty
  patch or removal of a missing key. A closed or suspended store returns
  `false` and logs a warning without running an updater.
- A functional update reads fresh values and applies the patch under the same
  exclusive lock. Return the input object unchanged to skip the write. Updaters
  must be synchronous. Updater and encoding errors throw before the patch
  writes anything.
- If MMKV rejects a write, `setState` returns `false`. Each rejected property
  logs a warning without its value and calls `onWriteRejected` with the
  property name, even if logging is muted. Successful writes remain stored.
  Subscribers see one refreshed snapshot when the outermost lock is released.
  The lock provides isolation without rollback.
- A decode error during creation or a functional update throws. A later change
  that cannot be decoded logs a warning and leaves the last valid snapshot
  visible. A subsequent valid batch restores live updates. A direct patch can
  repair a malformed value without reading it first.

## Persist a slice of state

```ts
import { createStore } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import { createMMKVStorage } from 'mhkv-zustand';

type Saved = { theme: string };
type Preferences = Saved & { choose: (theme: string) => void };

// store is an MMKVStore opened with your backend.
const preferences = createStore<Preferences>()(persist(
  (set) => ({ theme: 'system', choose: (theme) => set({ theme }) }),
  {
    name: 'preferences',
    storage: createMMKVStorage<Saved>(store),
    partialize: ({ theme }) => ({ theme }),
  },
));

preferences.getState().choose('dark');
```

Use the same options with React's `create` from `zustand`, or read the vanilla
store with `useStore(preferences, (s) => s.theme)`. Keep the MMKV store open
while the Zustand store uses it.

Zustand stores its usual JSON object with `state` and `version` under the
specified name. Hydration is synchronous with the default options. Zustand
owns `partialize`, `version`, `migrate`, `merge`, `onRehydrateStorage` and
`skipHydration`. The optional type argument describes the persisted slice.

### Storage options

```ts
const storage = createMMKVStorage<Saved>(store, {
  prefix: 'ui:', // preferences is stored under ui:preferences
  onWriteRejected: (key) => reportSaveFailure(key),
});
```

The adapter uses [core's string storage](../mhkv-core#a-localstorage-compatible-view)
and Zustand's `createJSONStorage`. It also accepts Zustand's JSON `replacer` and
`reviver`. Use distinct keys for Zustand, Jotai and plain values since each
consumer expects a different format.

### Updates and failures

- Zustand updates memory first. If MMKV rejects a write or removal, the adapter
  logs the operation and key through the backend logger and invokes
  `onWriteRejected` if supplied. The attempted value remains in memory.
- Direct writes through another MMKV handle do not update Zustand automatically.
  Call `await preferences.persist.rehydrate()` to merge saved state again.
- `preferences.persist.clearStorage()` removes the saved entry and leaves the
  in-memory state alone. Reset in-memory state through your own actions.
