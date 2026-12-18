// Bundles the gallery from ../src, the library's own source, so a change to a component shows here
// on the next reload with no build step in between.
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const librarySource = path.resolve(__dirname, '..', 'src') + path.sep
const appEntry = path.join(__dirname, 'App.tsx')

config.watchFolders = [librarySource]

// The library's source sits outside this app. Its imports of react, react-native and the other
// packages are resolved as if they were written here, so there is one copy of each: this app's.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const isPackage = !moduleName.startsWith('.') && !path.isAbsolute(moduleName)
  const origin = isPackage && context.originModulePath.startsWith(librarySource)
    ? { ...context, originModulePath: appEntry }
    : context
  return context.resolveRequest(origin, moduleName, platform)
}

module.exports = config
