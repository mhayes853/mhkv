# mhkv-zustand

Use an existing MMKV store with Zustand 5's [persist middleware](https://zustand.docs.pmnd.rs/reference/middlewares/persist).
The adapter works with [Node](../node-mhkv) and [React Native](../react-native-mhkv).
React is optional.

```sh
npm install mhkv-zustand zustand mhkv-core
```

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

## Storage options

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

## Updates and failures

- Zustand updates memory first. If MMKV rejects a write or removal, the adapter
  logs the operation and key through the backend logger and invokes
  `onWriteRejected` if supplied. The attempted value remains in memory.
- Direct writes through another MMKV handle do not update Zustand automatically.
  Call `await preferences.persist.rehydrate()` to merge saved state again.
- `preferences.persist.clearStorage()` removes the saved entry and leaves the
  in-memory state alone. Reset in-memory state through your own actions.
