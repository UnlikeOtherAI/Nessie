const { AndroidConfig, withAndroidManifest, withGradleProperties, withSettingsGradle } = require('expo/config-plugins')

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

// Every screen is Kotlin in one module, and R8 full-mode shrinking runs inside Gradle's JVM.
// Expo's 2 GiB default OOMs R8, and Kotlin's daemon takes its own limit unless given one.
const memory = {
  'org.gradle.jvmargs': '-Xmx6144m -XX:MaxMetaspaceSize=1024m -Dfile.encoding=UTF-8',
  'kotlin.daemon.jvmargs': '-Xmx4096m -XX:MaxMetaspaceSize=1024m',
}
function setMemory(properties) {
  const others = properties.filter(item => item.type !== 'property' || !(item.key in memory))
  return [...others, ...Object.entries(memory).map(([key, value]) => ({ type: 'property', key, value }))]
}
const withMemory = config => withGradleProperties(config, mod => {
  mod.modResults = setMemory(mod.modResults)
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

// Nessie Family has no widgets of its own (docs/standards/home-widgets.md). The library declares them for both apps.
const HOME_WIDGETS = {
  receiver: ['HomeWidgetProvider'], service: ['HomeWidgetJobs'], activity: ['HomeWidgetChooser'],
}
function removeHomeWidgets(manifest) {
  AndroidConfig.Manifest.ensureToolsAvailable(manifest)
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest)
  for (const [kind, names] of Object.entries(HOME_WIDGETS)) {
    const others = (application[kind] || []).filter(item => !names.some(name => item.$['android:name'].endsWith(name)))
    application[kind] = [...others, ...names.map(name => ({
      $: { 'android:name': `works.nessie.chat.${name}`, 'tools:node': 'remove' },
    }))]
  }
  return manifest
}

module.exports = config => withAndroidManifest(withMemory(withNessieUI(config)), mod => {
  mod.modResults = handleDisplayChanges(mod.modResults)
  if (config.android?.package === 'works.nessie.family') mod.modResults = removeHomeWidgets(mod.modResults)
  return mod
})
module.exports.handleDisplayChanges = handleDisplayChanges
module.exports.removeHomeWidgets = removeHomeWidgets
module.exports.setMemory = setMemory
