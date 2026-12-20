const { AndroidConfig, withAndroidManifest, withSettingsGradle } = require('expo/config-plugins')

// The Android host is generated. Include only the library, never its gallery or its app.
const withNessieUI = config => withSettingsGradle(config, mod => {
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

// A font-size change normally recreates the Activity and discards the live React Native
// route owner. Compose observes the new font scale through its view configuration.
function handleFontScale(manifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest)
  const key = 'android:configChanges'
  const changes = new Set((activity.$[key] || '').split('|').filter(Boolean))
  changes.add('fontScale')
  activity.$[key] = [...changes].join('|')
  return manifest
}

module.exports = config => withAndroidManifest(withNessieUI(config), mod => {
  mod.modResults = handleFontScale(mod.modResults)
  return mod
})
module.exports.handleFontScale = handleFontScale
