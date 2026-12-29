import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreSnapshot, MMKVStore, SnapshotKeys } from 'mhkv-core';
import { DISPOSE, readKey, snapshotSource, warnRejectedWrite } from 'mhkv-core/keys';
import { applyPatch, checkSelection } from './write.js';

type Replacement<State> = { [P in keyof State]: State[P] | undefined };
type Update<State, Patch> = Patch | ((state: State) => Patch);

export interface MMKVStoreOptions<K extends SnapshotKeys> {
  /** Called once per rejected property, even if warnings are muted. */
  readonly onWriteRejected?: (key: keyof K & string) => void;
}

/** A Zustand store whose state follows a fixed selection of MMKV keys. */
export interface MMKVStoreApi<State> extends Omit<StoreApi<State>, 'setState'>, Disposable {
  /** Returns whether every requested write succeeded. Undefined removes a value. */
  setState(update: Update<State, Partial<Replacement<State>>>, replace?: false): boolean;
  /** Replacement requires all selected properties and leaves other keys alone. */
  setState(update: Update<State, Replacement<State>>, replace: true): boolean;
  /** Stop following changes and accepting writes. The underlying MMKV store stays open. */
  dispose(): void;
}

/** Create a live vanilla Zustand store. Dispose it when the selection is no longer needed. */
export function createMMKVStore<K extends SnapshotKeys>(
  keys: K,
  store: MMKVStore,
  options: MMKVStoreOptions<K> = {},
): MMKVStoreApi<CoreSnapshot<K>> {
  type State = CoreSnapshot<K>;
  const selection = { ...keys };
  checkSelection(selection);
  const source = snapshotSource(store, selection, readKey);
  const read = () => source.read() as State;
  let state: StoreApi<State>;
  let disposed = false;

  // Subscribe before the first read so a concurrent writer cannot slip between them.
  // That read may itself detect an external change, already included in its result.
  const subscription = source.subscribe(() => {
    if (!state || disposed) return;
    let next: State;
    try {
      next = read();
    } catch {
      // A malformed external write must not detach the listener or cross the native callback.
      store.log.write('warning', 'mhkv-zustand', 'Could not decode MMKV snapshot. Keeping the last valid state.', 'subscribe');
      return;
    }
    state.setState(next, true);
  });

  try {
    state = createStore<State>(read);
  } catch (error) {
    subscription.cancel();
    throw error;
  }

  function setState(update: Update<State, Partial<Replacement<State>>>, replace = false): boolean {
    if (disposed) return false;
    const result = store.withExclusiveLock(() => {
      if (typeof update !== 'function') return applyPatch(store, selection, update, replace);
      const current = read();
      const patch = update(current);
      // Returning the same object is Zustand's no-op. Avoid persisting missing defaults.
      return patch === current ? [] : applyPatch(store, selection, patch, replace);
    });
    if (!result.locked) {
      store.log.write('warning', 'mhkv-zustand', 'MMKV unavailable for setState', 'setState');
      return false;
    }
    for (const name of result.value) {
      warnRejectedWrite(store.log, 'mhkv-zustand', 'setState', name);
      options.onWriteRejected?.(name);
    }
    return result.value.length === 0;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    subscription.cancel();
  }

  return { ...state, setState, dispose, [DISPOSE]: dispose };
}
