import { expect, places, test } from './app';

for (const place of places) {
  test(`every check passes in a ${place}`, async ({ load }) => {
    const tab = await load(place);
    const results = await tab.do('runChecks');
    expect(results.filter(({ passed }) => !passed)).toEqual([]);
    expect(results.length).toBeGreaterThan(10);
  });
}

test('React hooks show what they set', async ({ load }) => {
  const { page } = await load('page');
  await page.evaluate(() => window.e2e.runHooks());
  await expect(page.getByRole('status')).toHaveText('set by a hook 7');
});
