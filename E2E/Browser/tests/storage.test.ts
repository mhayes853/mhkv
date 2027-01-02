import { expect, openTab, places, test } from './app';

for (const place of places) {
  test.describe(`in a ${place}`, () => {
    test('values are there after a reload', async ({ load }) => {
      const tab = await load(place);
      expect(await tab.do('set', 'key', 'value')).toBe(true);
      await tab.do('flush');
      await tab.page.reload();
      await tab.do('load');
      expect(await tab.do('get', 'key')).toBe('value');
    });

    test('values are there on the next page of a site, and back on the last', async ({ load }) => {
      const tab = await load(place);
      await tab.do('set', 'key', 'value');
      await tab.do('flush');
      await tab.page.goto('/?next');
      await tab.do('load');
      expect(await tab.do('get', 'key')).toBe('value');
      await tab.page.goBack();
      await tab.do('load');
      expect(await tab.do('get', 'key')).toBe('value');
    });

    test('a second tab fails to load until the first is closed', async ({ context, load }) => {
      const first = await load(place);
      await first.do('set', 'key', 'value');
      const second = await openTab(context, place);
      await expect(second.do('load')).rejects.toThrow(/in use by another tab/);
      await first.do('close');
      await second.do('load');
      expect(await second.do('get', 'key')).toBe('value');
    });

    test('a tab killed while it writes leaves the store as it was after one of the writes', async ({
      context,
      load,
    }) => {
      const tab = await load(place);
      await tab.do('startWriting');
      await tab.page.waitForTimeout(1000);
      // Ends the tab's process at once in Chromium. Elsewhere, closing the tab ends its workers.
      await tab.page.goto('chrome://crash').catch(() => {});
      await tab.page.close();

      const next = await openTab(context, place);
      await next.do('load');
      const { last, isValid, wrong } = await next.do('writtenBefore');
      expect(isValid).toBe(true);
      expect(wrong).toEqual([]);
      expect(last).toBeGreaterThan(1000);
    });
  });
}

test('a page saves by itself what it writes', async ({ load }) => {
  const tab = await load('page');
  await tab.do('set', 'key', 'value');
  await tab.page.waitForTimeout(500);
  await tab.page.reload();
  await tab.do('load');
  expect(await tab.do('get', 'key')).toBe('value');
});

test('a page and a worker use the same files, one after the other', async ({ load }) => {
  const onPage = await load('page');
  await onPage.do('set', 'key', 'from a page');
  await onPage.do('close');
  const inWorker = await load('worker');
  expect(await inWorker.do('get', 'key')).toBe('from a page');
  await inWorker.do('set', 'key', 'from a worker');
  await inWorker.do('close');
  await onPage.do('load');
  expect(await onPage.do('get', 'key')).toBe('from a worker');
});

test('a page that is left right after a write has saved it', async ({ load }) => {
  const tab = await load('page');
  for (let round = 0; round < 15; round++) {
    await tab.page.evaluate((value) => {
      void window.e2e.page('set', ['key', value]);
      location.reload();
    }, `value ${round}`);
    await tab.page.waitForEvent('load');
    await tab.do('load');
    expect(await tab.do('get', 'key')).toBe(`value ${round}`);
  }
});
