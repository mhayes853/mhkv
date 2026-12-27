// @vitest-environment jsdom
import { act, StrictMode, useLayoutEffect } from 'react';
import { expect, test } from 'vitest';
import { rawWith } from '../../../test-support/raw.js';
import { render } from '../../../test-support/render.js';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import { createMHKV, Key, type MMKVStore } from '../src/index.js';
import { createReactHooks, type MMKVReactHooks, type ValueHookResult } from '../src/react.js';

function setUp() {
  const directory = temporaryDirectory();
  const client = createMHKV(rawWith(), { defaultDirectory: () => directory });
  return { client, hooks: createReactHooks(client) };
}

/** Renders a hook, and gives what it last returned. */
async function renderHook<T>(hook: () => T): Promise<{ readonly current: T }> {
  const result = {} as { current: T };
  function Component() {
    result.current = hook();
    return null;
  }
  await render(<StrictMode><Component /></StrictMode>);
  return result;
}

const bytes = new Uint8Array([1, 2, 3]).buffer;
const theme = Key.string('key', { default: 'light' });

const valueHooks: [
  name: string,
  use: (hooks: MMKVReactHooks, store: MMKVStore) => ValueHookResult<any>,
  missing: unknown,
  value: unknown,
][] = [
  ['useMMKVString', (hooks, store) => hooks.useMMKVString('key', store), undefined, 'text'],
  ['useMMKVNumber', (hooks, store) => hooks.useMMKVNumber('key', store), undefined, 1.5],
  ['useMMKVBoolean', (hooks, store) => hooks.useMMKVBoolean('key', store), undefined, false],
  ['useMMKVBuffer', (hooks, store) => hooks.useMMKVBuffer('key', store), undefined, bytes],
  ['useMMKVObject', (hooks, store) => hooks.useMMKVObject('key', store), undefined, { a: [1] }],
  ['useMMKVKey', (hooks, store) => hooks.useMMKVKey(theme, store), 'light', 'dark'],
];

test.for(valueHooks)('%s follows its key, writes it, and removes it', async ([, use, missing, value]) => {
  const { client, hooks } = setUp();
  using store = client.openTemporary();
  const result = await renderHook(() => use(hooks, store));
  expect(result.current[0]).toBe(missing);

  await act(() => result.current[1](value));
  expect(result.current[0]).toStrictEqual(value);
  await act(() => store.setString('other', 'unrelated'));
  expect(result.current[0]).toStrictEqual(value);

  await act(() => result.current[1](undefined));
  expect(result.current[0]).toBe(missing);
  expect(store.contains('key')).toBe(false);
});

test('a hook sees a write between its first render and its subscription', async () => {
  const { client, hooks } = setUp();
  using store = client.openTemporary();
  const result = await renderHook(() => {
    // Layout effects run before the effect in which the hook subscribes.
    useLayoutEffect(() => void store.setString('key', 'written'), []);
    return hooks.useMMKVString('key', store);
  });
  expect(result.current[0]).toBe('written');
});

test('useMMKVKeys and useMMKVListener follow every key', async () => {
  const { client, hooks } = setUp();
  using store = client.openTemporary();
  const heard: string[] = [];
  const keys = await renderHook(() => {
    hooks.useMMKVListener((key) => heard.push(key), store);
    return hooks.useMMKVKeys(store);
  });
  expect(keys.current).toStrictEqual([]);
  await act(() => store.setString('a', '1'));
  expect(keys.current).toStrictEqual(['a']);
  expect(heard).toStrictEqual(['a']);
});

test('useMMKV gives the default store, or the one it is asked for', async () => {
  const { hooks } = setUp();
  const stores = await renderHook(() => [hooks.useMMKV(), hooks.useMMKV({ id: 'other' })] as const);
  const name = await renderHook(() => hooks.useMMKVString('name'));
  const [shared, other] = stores.current;
  expect([shared.id, other.id]).toStrictEqual(['mmkv.default', 'other']);
  await act(() => shared.setString('name', 'blob'));
  expect(name.current[0]).toBe('blob');
});
