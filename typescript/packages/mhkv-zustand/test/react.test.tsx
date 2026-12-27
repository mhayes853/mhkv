// @vitest-environment jsdom
import { Key, openTemporary } from 'node-mhkv';
import { act } from 'react';
import { expect, test } from 'vitest';
import { create, useStore } from 'zustand';
import { persist } from 'zustand/middleware';
import { render } from '../../../test-support/render.js';
import { createMMKVStorage, createMMKVStore } from '../src/index.js';

test('React can defer persistence until hydration and save updates through a bound store', async () => {
  using store = openTemporary();
  store.setJSON('prefs', { state: { dark: true }, version: 0 });
  const initial = { dark: false };
  const usePrefs = create(persist(() => initial, {
    name: 'prefs',
    storage: createMMKVStorage(store),
    skipHydration: true,
  }));

  function Toggle() {
    const dark = usePrefs((state) => state.dark);
    return <button onClick={() => usePrefs.setState({ dark: !dark })}>{dark ? 'Dark' : 'Light'}</button>;
  }

  const { container } = await render(<Toggle />);
  const button = container.querySelector('button')!;
  expect(button.textContent).toBe('Light');
  await act(async () => { await usePrefs.persist.rehydrate(); });
  expect(button.textContent).toBe('Dark');
  await act(() => button.click());
  expect(button.textContent).toBe('Light');
  expect(store.getJSON('prefs')).toStrictEqual({ state: { dark: false }, version: 0 });
});

test('useStore selects live MMKV values and writes through the same vanilla store', async () => {
  using store = openTemporary();
  const count = Key.int32('count', { default: 0 });
  using counter = createMMKVStore({ count, label: Key.string('label') }, store);
  let renders = 0;

  function Counter() {
    const value = useStore(counter, (s) => s.count);
    renders++;
    return <button onClick={() => counter.setState((s) => ({ count: s.count + 1 }))}>{value}</button>;
  }

  const { container } = await render(<Counter />);
  const button = container.querySelector('button')!;
  expect(button.textContent).toBe('0');
  const before = renders;
  await act(() => { store.setString('label', 'unrelated'); });
  expect(renders).toBe(before);
  await act(() => { store.set(count, 4); });
  expect(button.textContent).toBe('4');
  await act(() => button.click());
  expect(button.textContent).toBe('5');
  expect(store.get(count)).toBe(5);
  await act(() => { counter.setState({ count: undefined }); });
  expect(button.textContent).toBe('0');
  expect(store.contains(count)).toBe(false);
});
