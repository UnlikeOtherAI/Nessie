const fs = require('node:fs')
const path = require('node:path')
const iosDeploymentTarget = require('./ios-deployment-target')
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
    const deploymentTarget = iosDeploymentTarget(result)
    const project = result.modResults
    const name = 'NessieDictationKeyboard'
    const existingTarget = project.pbxTargetByName(name)
    const directory = path.join(result.modRequest.platformProjectRoot, name)
    fs.mkdirSync(directory, { recursive: true })
    const source = path.join(__dirname, '../modules/nessie-dictation')
    for (const [from, to] of [
      [path.join(source, 'keyboard-ios/DictationKeyboard.swift'), 'DictationKeyboard.swift'],
      [path.join(source, 'keyboard-ios/KeyboardKeys.swift'), 'KeyboardKeys.swift'],
      [path.join(source, 'ios/KeyboardHandoff.swift'), 'KeyboardHandoff.swift'],
    ]) fs.copyFileSync(from, path.join(directory, to))
    const plist = require('@expo/plist').default
    fs.writeFileSync(path.join(directory, 'Info.plist'), plist.build({
      CFBundleDisplayName: 'Nessie Dictation', CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
      CFBundleName: name, CFBundleExecutable: '$(EXECUTABLE_NAME)', CFBundlePackageType: 'XPC!',
      CFBundleShortVersionString: config.version || '1.0.0', CFBundleVersion: config.ios.buildNumber || '1',
      NessieDictationAppGroup: group, NessieDictationScheme: scheme,
      NSExtension: { NSExtensionPointIdentifier: 'com.apple.keyboard-service',
        NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).DictationKeyboard',
        NSExtensionAttributes: { IsASCIICapable: true, PrefersRightToLeft: false,
          PrimaryLanguage: 'en-GB', RequestsOpenAccess: true } },
    }))
    fs.writeFileSync(path.join(directory, 'Keyboard.entitlements'), plist.build({ 'com.apple.security.application-groups': [group] }))
    const resources = []
    for (const locale of ['en', 'cs', 'de', 'fr', 'it', 'es']) {
      const folder = `${locale}.lproj`
      fs.cpSync(path.join(source, 'keyboard-ios', folder), path.join(directory, folder), { recursive: true })
      resources.push(`${name}/${folder}/Localizable.strings`)
    }
    const target = existingTarget ? { uuid: project.findTargetKey(name) } : project.addTarget(name, 'app_extension', name, `${identifier}.dictation-keyboard`)
    if (!existingTarget) project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid)
    if (existingTarget) {
      for (const file of ['NDStorage.mm', 'core.cpp', 'storage.cpp', 'library.cpp', 'history_sync.cpp', 'dispatch.cpp']) {
        if (project.hasFile(`${name}/${file}`)) project.removeSourceFile(`${name}/${file}`, { target: target.uuid })
      }
    }
    for (const file of ['DictationKeyboard.swift', 'KeyboardKeys.swift', 'KeyboardHandoff.swift']) {
      if (project.hasFile(`${name}/${file}`)) continue
      project.addSourceFile(`${name}/${file}`, { target: target.uuid,
        lastKnownFileType: file.endsWith('.swift') ? 'sourcecode.swift'
          : file.endsWith('.mm') ? 'sourcecode.cpp.objcpp' : 'sourcecode.cpp.cpp' })
    }
    if (!existingTarget) project.addBuildPhase(resources, 'PBXResourcesBuildPhase', 'Resources', target.uuid)
    if (!existingTarget) project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid)
    const configs = project.pbxXCBuildConfigurationSection()
    for (const entry of Object.values(configs)) {
      if (entry?.buildSettings?.PRODUCT_NAME !== `"${name}"` && entry?.buildSettings?.PRODUCT_NAME !== name) continue
      delete entry.buildSettings.SWIFT_OBJC_BRIDGING_HEADER
      Object.assign(entry.buildSettings, {
        INFOPLIST_FILE: `${name}/Info.plist`, CODE_SIGN_ENTITLEMENTS: `${name}/Keyboard.entitlements`,
        SWIFT_VERSION: '5.9',
        CLANG_CXX_LANGUAGE_STANDARD: '"c++17"', IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
        TARGETED_DEVICE_FAMILY: '"1,2"', APPLICATION_EXTENSION_API_ONLY: 'YES',
        CODE_SIGN_STYLE: 'Automatic', DEVELOPMENT_TEAM: config.ios.appleTeamId,
        PRODUCT_BUNDLE_IDENTIFIER: `${identifier}.dictation-keyboard`, GENERATE_INFOPLIST_FILE: 'NO',
      })
    }
    return result
  })
}
