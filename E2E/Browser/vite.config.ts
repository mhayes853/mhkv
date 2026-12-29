import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    // npm links the packages under test and the shared checks. As if they were installed, they then
    // find React, Jotai and the rest in the app, and not in the TypeScript workspace.
    preserveSymlinks: true,
  },
  // An app that uses web-mhkv needs this for the development server, as the package's README says.
  optimizeDeps: { exclude: ['web-mhkv', 'mhkv-core'] },
});
