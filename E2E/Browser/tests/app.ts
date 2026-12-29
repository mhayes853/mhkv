import { type BrowserContext, type Page, test as base } from '@playwright/test';
import type { ActionName, Actions } from '../src/actions';

export const places = ['page', 'worker'] as const;
export type Place = (typeof places)[number];

/** A tab with the app, which does what a test asks on its page or in its worker. */
export class Tab {
  readonly page: Page;
  readonly place: Place;

  constructor(page: Page, place: Place) {
    this.page = page;
    this.place = place;
  }

  do<Name extends ActionName>(
    name: Name,
    ...parameters: Parameters<Actions[Name]>
  ): Promise<Awaited<ReturnType<Actions[Name]>>> {
    return this.page.evaluate(
      ([place, action, all]) => window.e2e[place](action, all),
      [this.place, name, parameters as unknown[]] as const,
    ) as Promise<Awaited<ReturnType<Actions[Name]>>>;
  }
}

export async function openTab(context: BrowserContext, place: Place): Promise<Tab> {
  const page = await context.newPage();
  await page.goto('/');
  return new Tab(page, place);
}

/** Opens a tab with the package loaded. The tabs of a test share an origin's files. */
export const test = base.extend<{ load: (place: Place) => Promise<Tab> }>({
  // Playwright's own contexts are for private browsing, where WebKit has no files. An empty path is a
  // new profile, which is deleted after the test.
  context: async ({ playwright, browserName, launchOptions, channel, baseURL }, use) => {
    const options = { ...launchOptions, channel, baseURL };
    const context = await playwright[browserName].launchPersistentContext('', options);
    await use(context);
    await context.close();
  },
  load: async ({ context }, use) => {
    await use(async (place) => {
      const tab = await openTab(context, place);
      await tab.do('load');
      return tab;
    });
  },
});

export { expect } from '@playwright/test';
