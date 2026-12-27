const path = require('node:path')
const addAppExtension = require('./ios-app-extension')
const { AndroidConfig, withAndroidManifest, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins')

// The Android keyboard opens its own app on this app's scheme, read from the manifest.
const ANDROID_SCHEME_KEY = 'works.nessie.app-scheme'

/** Both app variants compile the same keyboard and delivery envelope. Only identities differ. */
module.exports = config => {
  const identifier = config.ios.bundleIdentifier
  const group = `group.${identifier}.dictation`
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme
  config = withEntitlementsPlist(config, result => {
    result.modResults['com.apple.security.application-groups'] = [
      ...new Set([...(result.modResults['com.apple.security.application-groups'] || []), group]),
    ]
    return result
  })
  config = withAndroidManifest(config, result => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults)
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, ANDROID_SCHEME_KEY, scheme)
    return result
  })
  config = withInfoPlist(config, result => {
    result.modResults.NessieDictationAppGroup = group
    result.modResults.UIBackgroundModes = [...new Set([...(result.modResults.UIBackgroundModes || []), 'audio'])]
    return result
  })
  return withXcodeProject(config, result => {
    const project = result.modResults
    const name = 'NessieDictationKeyboard'
    if (project.pbxTargetByName(name)) {
      for (const file of ['NDStorage.mm', 'core.cpp', 'storage.cpp', 'library.cpp', 'history_sync.cpp', 'dispatch.cpp']) {
        if (project.hasFile(`${name}/${file}`)) {
          project.removeSourceFile(`${name}/${file}`, { target: project.findTargetKey(name) })
        }
      }
    }
    const source = path.join(__dirname, '../modules/nessie-dictation')
    addAppExtension(config, result, {
      name, suffix: 'dictation-keyboard',
      sources: ['keyboard-ios/DictationKeyboard.swift', 'keyboard-ios/KeyboardKeys.swift', 'ios/KeyboardHandoff.swift']
        .map(file => path.join(source, file)),
      strings: path.join(source, 'keyboard-ios'),
      info: {
        CFBundleDisplayName: 'Nessie Dictation', NessieDictationAppGroup: group, NessieDictationScheme: scheme,
        NSExtension: { NSExtensionPointIdentifier: 'com.apple.keyboard-service',
          NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).DictationKeyboard',
          NSExtensionAttributes: { IsASCIICapable: true, PrefersRightToLeft: false,
            PrimaryLanguage: 'en-GB', RequestsOpenAccess: true } },
      },
      entitlements: { 'com.apple.security.application-groups': [group] },
      settings: { CLANG_CXX_LANGUAGE_STANDARD: '"c++17"' },
    })
    return result
  })
}
