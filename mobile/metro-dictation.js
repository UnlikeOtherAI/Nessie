const path = require('node:path')
// The shared manifest and UI catalogues are outside Expo's package-only watches.
module.exports = (config) => {
  const source = path.resolve(__dirname, '../native/dictation')
  config.watchFolders = [...new Set([...(config.watchFolders || []), source])]
  config.resolver.blockList = [config.resolver.blockList || []].flat().concat([
    /[/\\]native[/\\]dictation[/\\](?:target|core[/\\]build)[/\\].*/,
  ])
  return config
}
