const path = require('node:path')
const { withInfoPlist, withXcodeProject } = require('expo/config-plugins')
const addAppExtension = require('./ios-app-extension')
const sources = require('../modules/nessie-live-progress/widget-ios/sources')

const MODULE = path.join(__dirname, '../modules/nessie-live-progress')

/**
 * The widget extension: live progress on iPhone (docs/standards/live-progress.md)
 * and the Home Screen widgets people describe (docs/standards/home-widgets.md).
 * The second reads the designs and their key from the app group it shares with
 * the app, which `with-dictation-keyboard.js` gives the app.
 */
module.exports = config => {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme
  const group = `group.${config.ios.bundleIdentifier}.dictation`
  const family = config.extra?.nessieVariant?.id === 'family'
  config = withInfoPlist(config, mod => {
    mod.modResults.NSSupportsLiveActivities = true
    mod.modResults.NSSupportsLiveActivitiesFrequentUpdates = true
    return mod
  })
  return withXcodeProject(config, mod => {
    addAppExtension(config, mod, {
      name: 'NessieLiveProgressWidget', suffix: 'live-progress',
      sources: sources.map(file => path.join(MODULE, file)),
      strings: path.join(MODULE, 'widget-ios'),
      info: {
        CFBundleDisplayName: config.name, NessieAppScheme: scheme, NessieDictationAppGroup: group,
        NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
      },
      entitlements: { 'com.apple.security.application-groups': [group] },
      // The design system is compiled in, not linked, so its files are not a module here.
      settings: { SWIFT_ACTIVE_COMPILATION_CONDITIONS: `"$(inherited) NESSIE_WIDGET_EXTENSION${family ? ' NESSIE_FAMILY' : ''}"` },
    })
    return mod
  })
}
