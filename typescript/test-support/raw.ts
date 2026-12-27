import type { MHKVRaw } from 'mhkv-core/raw';
import { loadNodeBackend } from 'node-mhkv';

/** The backend of Node, with the functions a test makes up in place of its own. */
export function rawWith(overrides: Partial<MHKVRaw> = {}): MHKVRaw {
  return { ...loadNodeBackend(), ...overrides };
}
