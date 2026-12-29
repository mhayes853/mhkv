const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const linked = [
  path.resolve(__dirname, '../../typescript/packages'),
  path.resolve(__dirname, '../Support/Checks'),
];

config.watchFolders = [...(config.watchFolders ?? []), ...linked];

// npm links the packages under test and the shared checks, so on their own they would find React,
// Jotai and the rest in the node_modules of the TypeScript workspace, beside the app's own copies, or
// not at all. Two copies of React break hooks, and two of Jotai have a different RESET each. Looking
// from the app gives the packages what an installed copy of them would find.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const isLinked = linked.some((folder) => context.originModulePath.startsWith(folder + path.sep));
  const isBare = !moduleName.startsWith('.') && !path.isAbsolute(moduleName);
  if (isLinked && isBare) {
    const originModulePath = path.join(__dirname, 'package.json');
    return context.resolveRequest({ ...context, originModulePath }, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
