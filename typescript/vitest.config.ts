import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const packages = fileURLToPath(new URL('./packages', import.meta.url));

interface Manifest {
  readonly name: string;
  readonly exports: Readonly<Record<string, { readonly default: string }>>;
}

/**
 * Resolves each entry point of the packages to its source, so that tests share one copy of each
 * module and coverage names the lines that were written.
 */
const sources = fs.globSync(`${packages}/*/package.json`).flatMap((file) => {
  const { name, exports }: Manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Object.entries(exports).map(([entry, { default: built }]) => ({
    find: new RegExp(`^${name}${entry.slice(1)}$`),
    replacement: path.resolve(
      path.dirname(file),
      built.replace('/dist/', '/src/').replace(/\.js$/, '.ts'),
    ),
  }));
});

// Only a machine with the Swift SDK for WebAssembly has built it.
const hasModule = fs.existsSync(`${packages}/web-mhkv/wasm/mhkv.wasm`);

export default defineConfig({
  resolve: { alias: sources },
  test: {
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    exclude: hasModule ? [] : ['packages/web-mhkv/**'],
    // Some compile C++, start processes, or wait for one to be heard of.
    testTimeout: 60_000,
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      include: ['packages/*/src/**/*.ts'],
    },
  },
});
