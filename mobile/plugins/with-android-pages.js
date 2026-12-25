const { AndroidConfig, withAndroidManifest, withSettingsGradle } = require('expo/config-plugins')

// The Android host is generated. Include only the libraries, never a gallery or its app.
const LIBRARIES = {
  'nessie-ui': '../../packages/mobile-ui/android/nessie-ui',
  'nessie-family-ui': '../../packages/family-ui/android/nessie-family-ui',
}

const withNessieUI = config => withSettingsGradle(config, mod => {
  const settings = mod.modResults
  if (settings.language !== 'groovy') throw new Error('Expected Android settings.gradle')
  for (const [name, folder] of Object.entries(LIBRARIES)) {
    if (settings.contents.includes(`include ':${name}'`)) continue
    settings.contents += `
include ':${name}'
project(':${name}').projectDir = new File(rootDir, '${folder}')
`
  }
  return mod
})

// Keep the React Native route owner alive while Android updates the view
// configuration. Compose reads both settings when it measures the new layout.
function handleDisplayChanges(manifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(manifest)
  const key = 'android:configChanges'
  const changes = new Set((activity.$[key] || '').split('|').filter(Boolean))
  changes.add('fontScale')
  changes.add('density')
  activity.$[key] = [...changes].join('|')
  return manifest
}

module.exports = config => withAndroidManifest(withNessieUI(config), mod => {
  mod.modResults = handleDisplayChanges(mod.modResults)
  return mod
})
module.exports.handleDisplayChanges = handleDisplayChanges
