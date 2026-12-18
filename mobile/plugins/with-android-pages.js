const { withSettingsGradle } = require('expo/config-plugins')

// The Android host is generated. Include only the library, never its gallery or its app.
module.exports = config => withSettingsGradle(config, mod => {
  const settings = mod.modResults
  if (settings.language !== 'groovy') throw new Error('Expected Android settings.gradle')
  if (!settings.contents.includes("include ':nessie-ui'")) {
    settings.contents += `
include ':nessie-ui'
project(':nessie-ui').projectDir = new File(rootDir, '../../packages/mobile-ui/android/nessie-ui')
`
  }
  return mod
})
