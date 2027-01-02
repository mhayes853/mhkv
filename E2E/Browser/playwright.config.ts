import { defineConfig, devices } from '@playwright/test';

const BUILT = 'http://localhost:4173';
const DEVELOPMENT = 'http://localhost:5173';

const chromium = {
  ...devices['Desktop Chrome'],
  // The browser that people use, in place of a smaller one for tests. Playwright turns off the cache
  // of pages to go back to, whose workers must not keep the files from the next page of a site.
  channel: 'chromium',
  launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
};

export default defineConfig({
  testDir: 'tests',
  reporter: 'list',
  use: { baseURL: BUILT },
  webServer: [
    { command: 'npx vite build --logLevel error && npx vite preview --strictPort', url: BUILT },
    { command: 'npx vite --strictPort --logLevel error', url: DEVELOPMENT },
  ],
  projects: [
    { name: 'chromium', use: chromium },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
    {
      name: 'development server',
      use: { ...chromium, baseURL: DEVELOPMENT },
      testMatch: 'checks.test.ts',
    },
  ],
});
