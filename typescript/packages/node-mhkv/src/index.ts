import { createMHKV } from 'mhkv-core';
import { loadNodeBackend } from './raw.js';

export * from 'mhkv-core';
export { loadNodeBackend, type NodeBackendOptions } from './raw.js';

export const {
  raw,
  open,
  openTemporary,
  createMMKV,
  existsMMKV,
  deleteMMKV,
  directory,
  log,
  subscribeToIntegrityFailures,
} = createMHKV(loadNodeBackend());
