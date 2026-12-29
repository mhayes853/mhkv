# web-mhkv E2E

Runs [`web-mhkv`](../../typescript/packages/web-mhkv) in Chromium, Firefox and WebKit with
[Playwright](https://playwright.dev), once on a page and once in a worker of the app.

- [`checks.test.ts`](tests/checks.test.ts) runs the [checks](../Support/Checks) that the
  [React Native app](../ReactNative) runs too, those that are for a browser, and React's hooks. It runs
  against a production build made with Vite, and against Vite's development server.
- [`storage.test.ts`](tests/storage.test.ts) covers what happens to the files: reloading, going to
  another page and back, a second tab, passing them from a page to a worker, leaving a page right after
  a write, and a tab that is killed while it writes.

## Running

The app links the packages of the TypeScript workspace, so build them first. See
[`web-mhkv`](../../typescript/packages/web-mhkv#installation--building) for what the module needs.

```sh
cd typescript
npm ci
npm run build:wasm
npx tsc --build
cd ../E2E/Browser
npm ci
npx playwright install chromium firefox webkit
npm test
```

`npm test -- --project=chromium` runs one browser.
`npx vite` serves the app, whose console can do what the tests do, for example
`await e2e.worker('load', [])`.
