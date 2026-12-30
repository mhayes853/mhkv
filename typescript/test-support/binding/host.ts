import type { MHKVClient, MMKVStatus, MMKVStore } from 'mhkv-core';
import { expect } from 'vitest';

/** A binding under test, and where its stores are. */
export interface BindingHost {
  readonly mhkv: MHKVClient<MMKVStore>;
  /** Gives another directory, with no stores in it, each time. */
  readonly newDirectory: () => string;
  /** Changes a value of a closed store in its file, and gives what to open it with from then on. */
  corrupt(directory: string, id: string): Promise<MHKVClient<MMKVStore>>;
}

export type LoadBinding = () => Promise<BindingHost>;

/** Matches an `MMKVError` with this code, for `toThrow()`. */
export const failsWith = (code: MMKVStatus) =>
  expect.objectContaining({ name: 'MMKVError', code });
