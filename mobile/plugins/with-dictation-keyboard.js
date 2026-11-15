const fs = require('node:fs')
const path = require('node:path')
const { withEntitlementsPlist, withInfoPlist, withXcodeProject } = require('expo/config-plugins')

/** Both app variants compile the same extension and C++ sources. Only identities differ. */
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
  config = withInfoPlist(config, result => {
    result.modResults.NessieDictationAppGroup = group
    return result
  })
  return withXcodeProject(config, result => {
    const project = result.modResults
    const name = 'NessieDictationKeyboard'
    const existingTarget = project.pbxTargetByName(name)
    const directory = path.join(result.modRequest.platformProjectRoot, name)
    fs.mkdirSync(directory, { recursive: true })
    const source = path.join(__dirname, '../modules/nessie-dictation')
    const core = path.join(__dirname, '../../native/dictation/core')
    for (const [from, to] of [
      [path.join(source, 'keyboard-ios/DictationKeyboard.swift'), 'DictationKeyboard.swift'],
      [path.join(source, 'ios/NDStorage.h'), 'NDStorage.h'],
      [path.join(source, 'ios/NDStorage.mm'), 'NDStorage.mm'],
      [path.join(core, 'include/nessie_dictation.h'), 'nessie_dictation.h'],
      [path.join(core, 'include/nessie_dictation_dispatch.h'), 'nessie_dictation_dispatch.h'],
      [path.join(core, 'src/storage.hpp'), 'storage.hpp'],
      [path.join(core, 'src/storage.cpp'), 'storage.cpp'],
      [path.join(core, 'src/library.cpp'), 'library.cpp'],
      [path.join(core, 'src/history_sync.cpp'), 'history_sync.cpp'],
      [path.join(core, 'src/core.cpp'), 'core.cpp'], [path.join(core, 'src/dispatch.cpp'), 'dispatch.cpp'],
    ]) fs.copyFileSync(from, path.join(directory, to))
    const plist = require('@expo/plist').default
    fs.writeFileSync(path.join(directory, 'Info.plist'), plist.build({
      CFBundleDisplayName: 'Nessie Dictation', CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
      CFBundleName: name, CFBundleExecutable: '$(EXECUTABLE_NAME)', CFBundlePackageType: 'XPC!',
      CFBundleShortVersionString: config.version || '1.0.0', CFBundleVersion: config.ios.buildNumber || '1',
      NessieDictationAppGroup: group, NessieDictationScheme: scheme,
      NSExtension: { NSExtensionPointIdentifier: 'com.apple.keyboard-service',
        NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).DictationKeyboard',
        NSExtensionAttributes: { IsASCIICapable: false, PrefersRightToLeft: false,
          PrimaryLanguage: 'en-GB', RequestsOpenAccess: true } },
    }))
    fs.writeFileSync(path.join(directory, 'Keyboard.entitlements'), plist.build({ 'com.apple.security.application-groups': [group] }))
    fs.writeFileSync(path.join(directory, 'Bridging.h'), '#import "NDStorage.h"\n')
    const resources = []
    for (const locale of ['en', 'cs', 'de', 'fr', 'it', 'es']) {
      const folder = `${locale}.lproj`
      fs.cpSync(path.join(source, 'keyboard-ios', folder), path.join(directory, folder), { recursive: true })
      resources.push(`${name}/${folder}/Localizable.strings`)
    }
    if (existingTarget) return result
    const target = project.addTarget(name, 'app_extension', name, `${identifier}.dictation-keyboard`)
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid)
    for (const file of ['DictationKeyboard.swift', 'NDStorage.mm', 'core.cpp', 'storage.cpp', 'library.cpp', 'history_sync.cpp', 'dispatch.cpp']) {
      project.addSourceFile(`${name}/${file}`, { target: target.uuid,
        lastKnownFileType: file.endsWith('.swift') ? 'sourcecode.swift'
          : file.endsWith('.mm') ? 'sourcecode.cpp.objcpp' : 'sourcecode.cpp.cpp' })
    }
    project.addBuildPhase(resources, 'PBXResourcesBuildPhase', 'Resources', target.uuid)
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid)
    project.addFramework('libsqlite3.tbd', { target: target.uuid })
    const configs = project.pbxXCBuildConfigurationSection()
    for (const entry of Object.values(configs)) {
      if (entry?.buildSettings?.PRODUCT_NAME !== `"${name}"` && entry?.buildSettings?.PRODUCT_NAME !== name) continue
      Object.assign(entry.buildSettings, {
        INFOPLIST_FILE: `${name}/Info.plist`, CODE_SIGN_ENTITLEMENTS: `${name}/Keyboard.entitlements`,
        SWIFT_OBJC_BRIDGING_HEADER: `${name}/Bridging.h`, SWIFT_VERSION: '5.9',
        GCC_PREPROCESSOR_DEFINITIONS: ['"$(inherited)"', 'NESSIE_DICTATION_KEYBOARD=1'],
        CLANG_CXX_LANGUAGE_STANDARD: '"c++17"', IPHONEOS_DEPLOYMENT_TARGET: '16.4',
        TARGETED_DEVICE_FAMILY: '"1,2"', APPLICATION_EXTENSION_API_ONLY: 'YES',
        CODE_SIGN_STYLE: 'Automatic', DEVELOPMENT_TEAM: config.ios.appleTeamId,
        PRODUCT_BUNDLE_IDENTIFIER: `${identifier}.dictation-keyboard`, GENERATE_INFOPLIST_FILE: 'NO',
      })
    }
    return result
  })
}
