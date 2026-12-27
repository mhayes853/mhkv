import { loadNodeBackend } from 'node-mhkv';
import type { AppStateStatus } from 'react-native';
import { beforeEach, expect, test, vi } from 'vitest';
import { temporaryDirectory } from '../../../test-support/temporary.js';

const native = vi.hoisted(() => ({
  install: vi.fn<() => boolean>(),
  defaultDirectory: vi.fn<() => string>(),
  appGroupDirectory: vi.fn<(identifier: string) => string | null>(),
}));
const appState = vi.hoisted(() => ({ listeners: new Set<(state: string) => void>() }));

vi.mock('react-native', () => ({
  TurboModuleRegistry: { getEnforcing: () => native },
  AppState: {
    addEventListener(_type: 'change', listener: (state: string) => void) {
      appState.listeners.add(listener);
      return { remove: () => appState.listeners.delete(listener) };
    },
  },
}));

const enter = (state: AppStateStatus) => appState.listeners.forEach((listener) => listener(state));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('__MHKVRaw', undefined);
  native.install.mockImplementation(() => {
    globalThis.__MHKVRaw = loadNodeBackend();
    return true;
  });
});

test('the bindings are installed once, by the first use', async () => {
  const directory = temporaryDirectory();
  native.defaultDirectory.mockReturnValue(directory);
  const { createMMKV, existsMMKV, log } = await import('../src/index.js');
  expect(native.install).not.toHaveBeenCalled();

  using store = createMMKV();
  expect(store.directory).toBe(directory);
  expect(existsMMKV(store.id)).toBe(true);
  const level = log.minimumLevel;
  log.minimumLevel = 'error';
  expect(log.minimumLevel).toBe('error');
  log.minimumLevel = level;
  const heard = vi.fn();
  log.setHandler(heard);
  log.write('warning', 'app', 'text');
  log.setHandler(null);
  expect(heard).toHaveBeenCalledOnce();
  expect(native.install).toHaveBeenCalledTimes(1);
});

test('a failed install says what is missing', async () => {
  native.install.mockReturnValue(false);
  const { openTemporary } = await import('../src/index.js');
  expect(() => openTemporary()).toThrow(/Failed to install react-native-mhkv/);
});

test('appGroupDirectory() gives the directory, or throws when there is none', async () => {
  const { appGroupDirectory } = await import('../src/index.js');
  native.appGroupDirectory.mockReturnValueOnce('/group/mmkv').mockReturnValueOnce(null);
  expect(appGroupDirectory('group.app')).toBe('/group/mmkv');
  expect(() => appGroupDirectory('group.app')).toThrow(
    expect.objectContaining({ code: 'app-group-container-unavailable' }),
  );
});

test('bindAppStateSuspension() suspends open stores while the app is in the background', async () => {
  const { bindAppStateSuspension, Mode, openTemporary } = await import('../src/index.js');
  using store = openTemporary({ mode: Mode.MULTI_PROCESS });
  const closed = openTemporary({ mode: Mode.MULTI_PROCESS });
  closed.close();
  const suspension = bindAppStateSuspension([store, closed]);

  const suspended = (['inactive', 'background', 'inactive', 'active'] as const).map((state) => {
    enter(state);
    return store.isSuspended;
  });
  expect(suspended).toStrictEqual([false, true, true, false]);

  suspension.cancel();
  enter('background');
  expect(store.isSuspended).toBe(false);
});
