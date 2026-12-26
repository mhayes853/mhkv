import { assertBackendCompatible, type MHKVRaw } from 'mhkv-core/raw';
import NativeMHKV from './NativeMHKV.js';

export * from 'mhkv-core/raw';

declare global {
  // Installed onto the JSI global object by MHKVHostObject.cpp.
  // eslint-disable-next-line no-var
  var __MHKVRaw: MHKVRaw | undefined;
}

let cachedRaw: MHKVRaw | null = null;

/**
 * Installs (if needed) and returns the JSI `MHKVRaw` backend.
 * Verifies ABI compatibility immediately.
 */
export function loadReactNativeBackend(): MHKVRaw {
  if (cachedRaw !== null) {
    return cachedRaw;
  }
  if (globalThis.__MHKVRaw === undefined) {
    const installed = NativeMHKV.install();
    if (!installed || globalThis.__MHKVRaw === undefined) {
      throw new Error(
        'Failed to install react-native-mhkv JSI bindings. Ensure New Architecture / JSI is enabled and the native module is linked.',
      );
    }
  }
  const raw = globalThis.__MHKVRaw;
  assertBackendCompatible(raw);
  cachedRaw = raw;
  return raw;
}
