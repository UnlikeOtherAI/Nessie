const fs = require('node:fs')
const path = require('node:path')
const { withAppDelegate, withInfoPlist, withPodfile } = require('expo/config-plugins')

module.exports = config => {
  config = withPodfile(config, result => {
    const marker = '# Pinned Kelpie browser and the shared Nessie UOA provider.'
    if (!result.modResults.contents.includes(marker)) {
      const anchor = '  use_expo_modules!'
      if (!result.modResults.contents.includes(anchor)) throw new Error('Expo Podfile target changed')
      result.modResults.contents = result.modResults.contents.replace(anchor, () => anchor + '\n'
        + '  ' + marker + '\n'
        + "  pod 'KelpieBrowser', :path => File.join(__dir__, '../../vendor/kelpie/core/apple')\n"
        + "  pod 'NessieKelpieHost', :path => File.join(__dir__, '../../native/kelpie/apple')")
    }
    return result
  })
  config = withInfoPlist(config, result => {
    result.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [{
          UISceneConfigurationName: 'Nessie',
          UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).NessieSceneDelegate',
        }],
        UIWindowSceneSessionRoleExternalDisplayNonInteractive: [{
          UISceneConfigurationName: 'Kelpie',
          UISceneDelegateClassName: 'NessieKelpieExternalSceneDelegate',
        }],
      },
    }
    return result
  })
  return withAppDelegate(config, result => {
    let source = result.modResults.contents
    if (source.includes('// Nessie scene lifecycle')) return result
    const window = '    window = UIWindow(frame: UIScreen.main.bounds)'
    const start = '    factory.startReactNative(\n'
      + '      withModuleName: "main",\n      in: window,\n      launchOptions: launchOptions)'
    if (!source.includes(window) || !source.includes(start)) throw new Error('Expo AppDelegate startup changed')
    source = source.replace(window, '').replace(start, '')
    source = source.replace('  var window: UIWindow?', () => '  var window: UIWindow?\n'
      + '  var nessieLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?')
    source = source.replace('    let delegate = ReactNativeDelegate()', () =>
      '    nessieLaunchOptions = launchOptions\n    let delegate = ReactNativeDelegate()')
    const scene = fs.readFileSync(path.join(__dirname, 'ios/NessieSceneDelegate.swift'), 'utf8')
    result.modResults.contents = source + '\n// Nessie scene lifecycle\n' + scene
    return result
  })
}
