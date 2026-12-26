import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { openTemporary } from 'node-mhkv';
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createMMKVStorage } from '../src/index.js';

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

  const dom = new JSDOM(`<main>${renderToString(<Toggle />)}</main>`);
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { hydrateRoot } = await import('react-dom/client');
  const container = document.querySelector('main')!;
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(() => { root = hydrateRoot(container, <Toggle />); });
    const button = container.querySelector('button')!;
    assert.equal(button.textContent, 'Light');
    await act(async () => { await usePrefs.persist.rehydrate(); });
    assert.equal(button.textContent, 'Dark');
    await act(() => button.click());
    assert.equal(button.textContent, 'Light');
    assert.deepEqual(store.getJSON('prefs'), { state: { dark: false }, version: 0 });
  } finally {
    await act(() => root?.unmount());
    dom.window.close();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});
