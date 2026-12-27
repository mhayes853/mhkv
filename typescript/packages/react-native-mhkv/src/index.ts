import { createMHKV, type MHKVClient } from 'mhkv-core';
import { createReactHooks, type MMKVReactHooks } from 'mhkv-core/react';
import { defaultDirectory } from './platform.js';
import { loadReactNativeBackend } from './raw.js';

export * from 'mhkv-core';
export { type MMKVReactHooks, type ValueHookResult } from 'mhkv-core/react';
export { loadReactNativeBackend } from './raw.js';
export {
  appGroupDirectory,
  bindAppStateSuspension,
  defaultDirectory,
  type AppStateLike,
} from './platform.js';

let defaultClient: MHKVClient | undefined;
let defaultHooks: MMKVReactHooks | undefined;

function getClient(): MHKVClient {
  defaultClient ??= createMHKV(loadReactNativeBackend(), { defaultDirectory });
  return defaultClient;
}

function getHooks(): MMKVReactHooks {
  defaultHooks ??= createReactHooks(getClient());
  return defaultHooks;
}

/** Calls the function that `resolve` gives, so that the bindings are installed on first use. */
const lazy = <F extends (...args: never[]) => unknown>(resolve: () => F): F =>
  ((...args) => resolve()(...args)) as F;

// Core API bound to the React Native JSI backend
export const open = lazy(() => getClient().open);
export const openTemporary = lazy(() => getClient().openTemporary);
export const createMMKV = lazy(() => getClient().createMMKV);
export const existsMMKV = lazy(() => getClient().existsMMKV);
export const deleteMMKV = lazy(() => getClient().deleteMMKV);
export const directory = lazy(() => getClient().directory);
export const subscribeToIntegrityFailures = lazy(() => getClient().subscribeToIntegrityFailures);
export const log: MHKVClient['log'] = {
  get minimumLevel() {
    return getClient().log.minimumLevel;
  },
  set minimumLevel(level) {
    getClient().log.minimumLevel = level;
  },
  write(...args) {
    getClient().log.write(...args);
  },
  setHandler(handler) {
    getClient().log.setHandler(handler);
  },
};

// React hooks (react-native-mmkv v4 drop-in + typed Key hook)
export const useMMKV = lazy(() => getHooks().useMMKV);
export const useMMKVString = lazy(() => getHooks().useMMKVString);
export const useMMKVNumber = lazy(() => getHooks().useMMKVNumber);
export const useMMKVBoolean = lazy(() => getHooks().useMMKVBoolean);
export const useMMKVBuffer = lazy(() => getHooks().useMMKVBuffer);
export const useMMKVObject = lazy(() => getHooks().useMMKVObject);
export const useMMKVKeys = lazy(() => getHooks().useMMKVKeys);
export const useMMKVListener = lazy(() => getHooks().useMMKVListener);
export const useMMKVKey = lazy(() => getHooks().useMMKVKey);
