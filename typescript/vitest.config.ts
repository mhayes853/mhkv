import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const packages = fileURLToPath(new URL('./packages', import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run the sources of every package, so that there is one copy of each module and coverage
    // names the lines that were written.
    alias: [
      { find: /^((?:mhkv|node|react-native)-[a-z]+)$/, replacement: `${packages}/$1/src/index.ts` },
      { find: /^mhkv-core\/(raw|react)$/, replacement: `${packages}/mhkv-core/src/$1.ts` },
    ],
  },
  test: {
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    // Some compile C++, start processes, or wait for one to be heard of.
    testTimeout: 60_000,
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      include: ['packages/*/src/**/*.ts'],
    },
  },
});
