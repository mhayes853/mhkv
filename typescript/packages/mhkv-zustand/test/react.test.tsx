import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { Key, openTemporary } from 'node-mhkv';
import { act, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { create, useStore } from 'zustand';
import { persist } from 'zustand/middleware';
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

  await hydrate(<Toggle />, async (container) => {
    const button = container.querySelector('button')!;
    assert.equal(button.textContent, 'Light');
    await act(async () => { await usePrefs.persist.rehydrate(); });
    assert.equal(button.textContent, 'Dark');
    await act(() => button.click());
    assert.equal(button.textContent, 'Light');
    assert.deepEqual(store.getJSON('prefs'), { state: { dark: false }, version: 0 });
  });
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

  await hydrate(<Counter />, async (container) => {
    const button = container.querySelector('button')!;
    assert.equal(button.textContent, '0');
    const before = renders;
    await act(() => { store.setString('label', 'unrelated'); });
    assert.equal(renders, before);
    await act(() => { store.set(count, 4); });
    assert.equal(button.textContent, '4');
    await act(() => button.click());
    assert.equal(button.textContent, '5');
    assert.equal(store.get(count), 5);
    await act(() => { counter.setState({ count: undefined }); });
    assert.equal(button.textContent, '0');
    assert.equal(store.contains(count), false);
  });
});

async function hydrate(element: ReactElement, check: (container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM(`<main>${renderToString(element)}</main>`);
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { hydrateRoot } = await import('react-dom/client');
  const container = document.querySelector('main')!;
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(() => { root = hydrateRoot(container, element); });
    await check(container);
  } finally {
    await act(() => root?.unmount());
    dom.window.close();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
}
