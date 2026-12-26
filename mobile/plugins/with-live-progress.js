const path = require('node:path')
const { withInfoPlist, withXcodeProject } = require('expo/config-plugins')
const addAppExtension = require('./ios-app-extension')
const sources = require('../modules/nessie-live-progress/widget-ios/sources.json')

const MODULE = path.join(__dirname, '../modules/nessie-live-progress')

/**
 * Live progress on iPhone (docs/standards/live-progress.md): the widget
 * extension that draws the Live Activity. The app's pods are not linked into
 * an extension, so it compiles the few files of the design system it uses.
 */
module.exports = config => {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme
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
        CFBundleDisplayName: config.name, NessieAppScheme: scheme,
        NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
      },
    })
    return mod
  })
}
