const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Ensure ws resolves to its browser stub (React Native has native WebSocket)
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
};

// Resolve 'node:' prefixed modules that some packages use
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith('node:')) {
    return context.resolveRequest(context, moduleName.slice(5), platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
