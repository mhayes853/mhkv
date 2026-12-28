import { AppState, type AppStateStatus } from 'react-native';
import { createSubscription, MMKVError, type MMKVStore, type Subscription } from 'mhkv-core';
import NativeMHKV from './NativeMHKV.js';

/**
 * Returns the platform default MMKV directory (`Documents/mmkv` on iOS, `filesDir/mmkv` on Android),
 * matching `react-native-mmkv`'s default directory and Swift's `MMKVDirectory.reactNative()`.
 */
export function defaultDirectory(): string {
  return NativeMHKV.defaultDirectory();
}

/**
 * Returns the `mmkv` directory inside an iOS App Group container.
 * Throws `MMKVError` with code `'app-group-container-unavailable'` if the container cannot be reached.
 */
export function appGroupDirectory(identifier: string): string {
  const dir = NativeMHKV.appGroupDirectory(identifier);
  if (dir === null || dir.length === 0) {
    throw new MMKVError(
      'app-group-container-unavailable',
      `App group container "${identifier}" is unavailable`,
    );
  }
  return dir;
}

export interface AppStateLike {
  addEventListener(
    type: 'change',
    listener: (state: AppStateStatus) => void,
  ): { remove(): void };
}

/**
 * Suspends every store in `stores` when the app enters the `'background'` state and resumes them
 * when it becomes `'active'` again, protecting iOS multi-process/app-group stores from `0xDEAD10CC`.
 */
export function bindAppStateSuspension(
  stores: Iterable<MMKVStore>,
  appState: AppStateLike = AppState,
): Subscription {
  const list = [...stores];
  let suspended = false;

  const nativeSubscription = appState.addEventListener('change', (state) => {
    if (state !== 'background' && state !== 'active') return;
    const suspend = state === 'background';
    if (suspend === suspended) return;
    suspended = suspend;
    for (const store of list) {
      if (store.isClosed) continue;
      if (suspend) store.suspend();
      else store.resume();
    }
  });
  return createSubscription(() => nativeSubscription.remove());
}
