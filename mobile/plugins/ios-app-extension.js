const fs = require('node:fs')
const path = require('node:path')
const iosDeploymentTarget = require('./ios-deployment-target')

const LOCALES = ['en', 'cs', 'de', 'fr', 'it', 'es']

/**
 * Adds one app extension to the generated Xcode project, or brings the one
 * that is there up to date. Its Swift files, words and Info.plist are written
 * to a folder of its own, so nothing of it is part of the app target.
 *
 * `strings` holds a `<locale>.lproj` folder for each language, `info` the
 * extension's own Info.plist keys, `settings` its own build settings.
 */
module.exports = function addAppExtension(config, mod, extension) {
  const { name, suffix, sources, strings, info, entitlements, settings } = extension
  const plist = require('@expo/plist').default
  const deploymentTarget = iosDeploymentTarget(mod)
  const project = mod.modResults
  const identifier = `${config.ios.bundleIdentifier}.${suffix}`
  const directory = path.join(mod.modRequest.platformProjectRoot, name)
  fs.mkdirSync(directory, { recursive: true })
  for (const source of sources) fs.copyFileSync(source, path.join(directory, path.basename(source)))
  fs.writeFileSync(path.join(directory, 'Info.plist'), plist.build({
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)', CFBundleName: name,
    CFBundleExecutable: '$(EXECUTABLE_NAME)', CFBundlePackageType: 'XPC!',
    CFBundleShortVersionString: config.version || '1.0.0', CFBundleVersion: config.ios.buildNumber || '1', ...info,
  }))
  if (entitlements) fs.writeFileSync(path.join(directory, `${name}.entitlements`), plist.build(entitlements))
  const resources = LOCALES.map(locale => {
    const folder = `${locale}.lproj`
    fs.cpSync(path.join(strings, folder), path.join(directory, folder), { recursive: true })
    return `${name}/${folder}/Localizable.strings`
  })
  const existing = project.pbxTargetByName(name)
  const target = existing ? { uuid: project.findTargetKey(name) }
    : project.addTarget(name, 'app_extension', name, identifier)
  if (!existing) project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid)
  for (const file of sources.map(source => `${name}/${path.basename(source)}`)) {
    if (!project.hasFile(file)) {
      project.addSourceFile(file, { target: target.uuid, lastKnownFileType: 'sourcecode.swift' })
    }
  }
  if (!existing) {
    project.addBuildPhase(resources, 'PBXResourcesBuildPhase', 'Resources', target.uuid)
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid)
  }
  for (const entry of Object.values(project.pbxXCBuildConfigurationSection())) {
    if (entry?.buildSettings?.PRODUCT_NAME !== `"${name}"` && entry?.buildSettings?.PRODUCT_NAME !== name) continue
    delete entry.buildSettings.SWIFT_OBJC_BRIDGING_HEADER
    Object.assign(entry.buildSettings, {
      INFOPLIST_FILE: `${name}/Info.plist`, GENERATE_INFOPLIST_FILE: 'NO',
      ...(entitlements ? { CODE_SIGN_ENTITLEMENTS: `${name}/${name}.entitlements` } : {}),
      SWIFT_VERSION: '5.9', IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
      TARGETED_DEVICE_FAMILY: '"1,2"', APPLICATION_EXTENSION_API_ONLY: 'YES',
      CODE_SIGN_STYLE: 'Automatic', DEVELOPMENT_TEAM: config.ios.appleTeamId,
      PRODUCT_BUNDLE_IDENTIFIER: identifier, ...settings,
    })
  }
}
