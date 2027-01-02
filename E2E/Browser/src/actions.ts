import { type CheckResult, runChecks, sharedChecks } from 'mhkv-e2e-checks';
import { loadMHKV, type WebBackendOptions, type WebMHKV } from 'web-mhkv';
import { browserChecks } from './browser-checks';
import { startWriting, type Written, writtenBefore } from './interrupted-writes';

let mhkv: WebMHKV;

/** What a test can have done where the package is loaded, which is this page or this worker. */
export const actions = {
  async load(options?: WebBackendOptions): Promise<void> {
    mhkv = await loadMHKV(options);
  },
  flush: (): Promise<void> => mhkv.flush(),
  close: (): Promise<void> => mhkv.close(),
  runChecks: (): CheckResult[] => runChecks([...sharedChecks(mhkv), ...browserChecks(mhkv)]),
  set: (key: string, value: string): boolean => mhkv.createMMKV().setString(key, value),
  get: (key: string): string | undefined => mhkv.createMMKV().getString(key),
  startWriting: (): void => startWriting(mhkv),
  writtenBefore: (): Written => writtenBefore(mhkv),
};

export type Actions = typeof actions;
export type ActionName = keyof Actions;

export const run = async (name: ActionName, parameters: unknown[]): Promise<unknown> =>
  (actions[name] as (...all: unknown[]) => unknown)(...parameters);

export const loaded = (): WebMHKV => mhkv;
