import { createMHKV, type MHKVClient } from 'mhkv-core';
import { loadNodeBackend, type NodeBackendOptions } from './raw.js';

export * from 'mhkv-core';
export { loadNodeBackend, type NodeBackendOptions } from './raw.js';

let defaultClient: MHKVClient | null = null;

function getDefaultClient(): MHKVClient {
  if (defaultClient === null) {
    defaultClient = createMHKV(loadNodeBackend());
  }
  return defaultClient;
}

export const raw: MHKVClient['raw'] = getDefaultClient().raw;
export const open: MHKVClient['open'] = (...args) => getDefaultClient().open(...args);
export const openTemporary: MHKVClient['openTemporary'] = (...args) =>
  getDefaultClient().openTemporary(...args);
export const createMMKV: MHKVClient['createMMKV'] = (...args) =>
  getDefaultClient().createMMKV(...args);
export const existsMMKV: MHKVClient['existsMMKV'] = (...args) =>
  getDefaultClient().existsMMKV(...args);
export const deleteMMKV: MHKVClient['deleteMMKV'] = (...args) =>
  getDefaultClient().deleteMMKV(...args);
export const directory: MHKVClient['directory'] = (...args) =>
  getDefaultClient().directory(...args);
export const log: MHKVClient['log'] = getDefaultClient().log;
export const subscribeToIntegrityFailures: MHKVClient['subscribeToIntegrityFailures'] = (
  ...args
) => getDefaultClient().subscribeToIntegrityFailures(...args);
