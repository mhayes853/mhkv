// @vitest-environment jsdom
import { Provider, useAtom, useAtomValue, useSetAtom } from 'jotai';
import { atomWithStorage, RESET } from 'jotai/utils';
import { Key, openTemporary } from 'node-mhkv';
import { act, StrictMode } from 'react';
import { expect, test, vi } from 'vitest';
import { render } from '../../../test-support/render.js';
import { atomWithMMKV, atomWithMMKVSnapshot, createMMKVStorage } from '../src/index.js';

test('React reads coherent snapshots, writes through hooks and releases listeners on unmount', async () => {
  using store = openTemporary();
  const count = Key.int32('count', { default: 0 });
  const name = Key.string('name', { default: 'Guest' });
  const counter = atomWithMMKV(count, store);
  const pair = atomWithMMKVSnapshot({ name, count }, store);
  const subscribe = vi.spyOn(store, 'subscribe');
  const subscribeKey = vi.spyOn(store, 'subscribeKey');
  const accepted: boolean[] = [];

  function Counter() {
    const [value, setCount] = useAtom(counter);
    const snapshot = useAtomValue(pair);
    const reset = useSetAtom(counter);
    return <>
      <button onClick={() => accepted.push(setCount((n) => n + 1))}>{value}</button>
      <button onClick={() => accepted.push(reset(RESET))}>Reset</button>
      <output>{snapshot.name} {snapshot.count}</output>
    </>;
  }

  const { container, root } = await render(<StrictMode><Provider><Counter /></Provider></StrictMode>);
  const [increment, reset] = container.querySelectorAll('button');
  const output = container.querySelector('output')!;
  expect(output.textContent).toBe('Guest 0');
  await act(() => {
    store.withExclusiveLock((s) => {
      s.set(name, 'Ada');
      s.set(count, 4);
    });
  });
  expect(output.textContent).toBe('Ada 4');
  await act(() => increment!.click());
  expect(store.getInt32('count')).toBe(5);
  expect(output.textContent).toBe('Ada 5');
  await act(() => reset!.click());
  expect(store.contains(count)).toBe(false);
  expect(increment!.textContent).toBe('0');
  expect(accepted).toStrictEqual([true, true]);

  const cancelSnapshot = vi.spyOn(subscribe.mock.results.at(-1)!.value, 'cancel');
  const cancelValue = vi.spyOn(subscribeKey.mock.results.at(-1)!.value, 'cancel');
  await act(() => root.render(null));
  expect(cancelSnapshot).toHaveBeenCalledOnce();
  expect(cancelValue).toHaveBeenCalledOnce();
});

test('atomWithStorage restores the rendered value when a button write is rejected', async () => {
  using store = openTemporary();
  store.setString('theme', '"dark"');
  const theme = atomWithStorage('theme', 'light', createMMKVStorage(store));

  function Toggle() {
    const [value, set] = useAtom(theme);
    return <button onClick={() => set((v) => v === 'dark' ? 'light' : 'dark')}>{value}</button>;
  }

  const { container } = await render(<StrictMode><Provider><Toggle /></Provider></StrictMode>);
  const button = container.querySelector('button')!;
  expect(button.textContent).toBe('dark');
  await act(() => button.click());
  expect(store.getString('theme')).toBe('"light"');
  await act(() => { store.setString('theme', '"dark"'); });
  expect(button.textContent).toBe('dark');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(store, 'setString').mockReturnValue(false);
  await act(() => button.click());
  expect(warn).toHaveBeenCalledOnce();
  expect(button.textContent).toBe('dark');
  expect(store.getString('theme')).toBe('"dark"');
});
