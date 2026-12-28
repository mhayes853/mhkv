import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Metro from 'metro';
import { expect, test } from 'vitest';
import { temporaryDirectory } from '../../../test-support/temporary.js';
import manifest from '../package.json' with { type: 'json' };

const workspaceRoot = fileURLToPath(new URL('../../..', import.meta.url));

test.for(['ios', 'android'])('Metro bundles every entry point for %s', async (platform) => {
  const directory = temporaryDirectory();
  const defaults = await Metro.loadConfig({ cwd: directory, config: undefined });
  const config = Metro.mergeConfig(defaults, {
    projectRoot: directory,
    watchFolders: [directory, workspaceRoot],
    maxWorkers: 1,
    cacheStores: [],
    fileMapCacheDirectory: directory,
    reporter: { update: () => {} },
    resolver: {
      useWatchman: false,
      nodeModulesPaths: [path.join(workspaceRoot, 'node_modules')],
      unstable_conditionNames: ['react-native'],
      // What the app provides. Bundling React Native needs its own Babel preset.
      resolveRequest: (context, name, target) =>
        name === 'react' || name === 'react-native'
          ? { type: 'empty' }
          : context.resolveRequest(context, name, target),
    },
    transformer: {
      getTransformOptions: async () => ({
        transform: { experimentalImportSupport: true, inlineRequires: false },
      }),
    },
  });
  for (const entry of Object.keys(manifest.exports)) {
    const name = `react-native-mhkv${entry.slice(1)}`;
    const app = path.join(directory, 'app.js');
    fs.writeFileSync(app, `import * as mhkv from '${name}';\nglobalThis.mhkv = mhkv;\n`);
    const { code } = await Metro.runBuild(config, {
      entry: app,
      platform,
      dev: false,
      minify: false,
      out: path.join(directory, 'bundle.js'),
    });
    expect(code, `${name} is missing the native backend`).toMatch(/__MHKVRaw/);
  }
});
