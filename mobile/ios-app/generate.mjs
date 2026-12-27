#!/usr/bin/env node
/**
 * Generates the pure-native Swift / SwiftUI / UIKit Xcode project for Nessie (or Nessie Family)
 * under `mobile/ios-app/Generated/` via XcodeGen + SwiftPM — zero React Native, Expo, or Hermes.
 *
 * Usage:
 *   node mobile/ios-app/generate.mjs                  # builds Nessie.xcodeproj
 *   NESSIE_APP_VARIANT=family node mobile/ios-app/generate.mjs  # builds NessieFamily.xcodeproj
 *   node mobile/ios-app/generate.mjs --no-xcodegen    # generate config/resources/project.yml only
 */
import { spawnSync } from 'node:child_process'
import {
  cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, join, posix, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const iosAppDir = fileURLToPath(new URL('.', import.meta.url))
const mobileDir = resolve(iosAppDir, '..')
const repoRoot = resolve(mobileDir, '..')
const generatedDir = join(iosAppDir, 'Generated')
const noXcodeGen = process.argv.includes('--no-xcodegen')

const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']
const KEYBOARD_LOCALES = ['en', 'cs', 'de', 'fr', 'it', 'es']
const SHERPA_RELEASE = 'sherpa-onnx-ios-v1.12.35-1'
const SHERPA_URL = `https://github.com/XDcobra/react-native-sherpa-onnx/releases/download/${SHERPA_RELEASE}/sherpa_onnx.xcframework.zip`
const WEBRTC_SPM_URL = 'https://github.com/webrtc-sdk/Specs.git'
const WEBRTC_SPM_VERSION = '144.7559.15'
const FIREBASE_SPM_URL = 'https://github.com/firebase/firebase-ios-sdk.git'
const FIREBASE_SPM_VERSION = '12.18.0'
const USAGE_PROD_ENDPOINT = 'https://unlikeotherai.com/_metrics/v1/collect/nessie'

const run = (cmd, args, cwd = repoRoot) => {
  const isWin = process.platform === 'win32'
  const executable = isWin && (cmd === 'pnpm' || cmd === 'npx') ? `${cmd}.cmd` : cmd
  const res = spawnSync(executable, args, { cwd, stdio: 'inherit', shell: isWin && executable.endsWith('.cmd') })
  if (res.error) throw res.error
  if (res.status !== 0) process.exit(res.status || 1)
}

const xmlEscape = value => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const toPlistXml = value => {
  const encode = (val, indent) => {
    const pad = '  '.repeat(indent)
    if (val === null || val === undefined) return ''
    if (typeof val === 'boolean') return `${pad}<${val ? 'true' : 'false'}/>`
    if (typeof val === 'number') return `${pad}<${Number.isInteger(val) ? 'integer' : 'real'}>${val}</${Number.isInteger(val) ? 'integer' : 'real'}>`
    if (typeof val === 'string') return `${pad}<string>${xmlEscape(val)}</string>`
    if (Array.isArray(val)) {
      if (val.length === 0) return `${pad}<array/>`
      return `${pad}<array>\n${val.map(v => encode(v, indent + 1)).join('\n')}\n${pad}</array>`
    }
    const entries = Object.entries(val).filter(([, v]) => v !== undefined)
    if (entries.length === 0) return `${pad}<dict/>`
    const body = entries.map(([k, v]) => `${pad}  <key>${xmlEscape(k)}</key>\n${encode(v, indent + 1)}`).join('\n')
    return `${pad}<dict>\n${body}\n${pad}</dict>`
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" '
    + '"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    + `<plist version="1.0">\n${encode(value, 0)}\n</plist>\n`
}

const yamlQuote = value => JSON.stringify(String(value))

const toYaml = (value, indent = 0) => {
  const pad = '  '.repeat(indent)
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') return yamlQuote(value)
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    return value.map(item => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const lines = toYaml(item, indent + 1).split('\n')
        return `${pad}- ${lines[0].trimStart()}\n${lines.slice(1).join('\n')}`.trimEnd()
      }
      return `${pad}- ${toYaml(item, indent + 1)}`
    }).join('\n')
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined)
  if (entries.length === 0) return '{}'
  return entries.map(([k, v]) => {
    const key = /^[A-Za-z0-9_.-]+$/.test(k) ? k : yamlQuote(k)
    if (v && typeof v === 'object' && (Array.isArray(v) ? v.length > 0 : Object.keys(v).length > 0)) {
      return `${pad}${key}:\n${toYaml(v, indent + 1)}`
    }
    return `${pad}${key}: ${toYaml(v, indent + 1)}`
  }).join('\n')
}

const hexToRgb = hex => {
  const clean = hex.replace(/^#/, '')
  const num = Number.parseInt(clean, 16)
  return {
    r: (((num >> 16) & 255) / 255).toFixed(4),
    g: (((num >> 8) & 255) / 255).toFixed(4),
    b: ((num & 255) / 255).toFixed(4),
  }
}

const resolveVariantConfig = () => {
  const appJson = JSON.parse(readFileSync(join(mobileDir, 'app.json'), 'utf8')).expo
  const { resolveAppVariant } = require(join(mobileDir, 'variants/index.js'))
  const { hostedLinks } = require(join(mobileDir, 'variants/hosted-links.js'))
  const variant = resolveAppVariant()
  const isFamily = variant?.id === 'family'
  const appName = variant?.name ?? appJson.name
  const projectName = appName.replaceAll(' ', '')
  const bundleID = variant?.bundleIdentifier ?? appJson.ios.bundleIdentifier
  const scheme = variant?.scheme ?? appJson.scheme
  const adminURL = (process.env.EXPO_PUBLIC_ADMIN_URL || process.env.NESSIE_ADMIN_URL
    || variant?.adminUrl || 'https://app.nessie.works').replace(/\/+$/, '')
  const adminParsed = new URL(adminURL)
  const hosted = adminParsed.origin === 'https://app.nessie.works'
    || adminParsed.origin === 'https://family.nessie.works'
  const apiOrigin = (process.env.EXPO_PUBLIC_CHAT_API_ORIGIN || process.env.NESSIE_API_URL
    || (hosted ? 'https://api.nessie.works' : adminParsed.origin)).replace(/\/+$/, '')
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(adminParsed.hostname)
  const usageEndpoint = process.env.EXPO_PUBLIC_PRODUCT_ANALYTICS_ENDPOINT
    ?? (loopback ? '' : USAGE_PROD_ENDPOINT)
  const baseLocaleFile = isFamily ? variant.locales['en-GB'] : appJson.locales['en-GB']
  const baseUsageCopy = JSON.parse(readFileSync(resolve(mobileDir, baseLocaleFile), 'utf8')).ios
  return {
    isFamily,
    variantID: isFamily ? 'family' : 'nessie',
    appName,
    projectName,
    bundleID,
    scheme,
    appGroup: `group.${bundleID}.dictation`,
    teamID: appJson.ios.appleTeamId,
    version: appJson.version,
    buildNumber: variant?.iosBuildNumber ?? appJson.ios.buildNumber,
    adminURL,
    apiOrigin,
    usageEndpoint,
    guidesURL: isFamily ? '' : 'https://nessie.works/docs',
    associatedDomains: hostedLinks(isFamily).associatedDomains,
    iconPath: resolve(mobileDir, variant?.icon ?? appJson.icon),
    iconLightPath: resolve(mobileDir, isFamily ? variant.icon : './assets/icon-light.png'),
    splashMarkPath: resolve(mobileDir, variant?.splashImage ?? './assets/splash-icon-rounded.png'),
    splashSize: variant?.splashImageWidth ?? 72,
    splashBg: variant?.chrome?.paper ?? '#07152C',
    chrome: variant?.chrome ?? {
      paper: '#07152C', ink: '#f2f4f8', muted: '#9aa4b2', accent: '#2f80ed', accentStrong: '#1c6dd0',
    },
    locales: variant?.locales ?? appJson.locales,
    baseUsageCopy,
    googleServicesFile: resolve(mobileDir, variant?.iosGoogleServicesFile
      ?? process.env.NESSIE_IOS_GOOGLE_SERVICES_PLIST ?? './GoogleService-Info.plist'),
    privacyManifest: appJson.ios.privacyManifests,
    baseInfoPlist: appJson.ios.infoPlist,
  }
}

const walkFiles = (dir, filter = () => true) => {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walkFiles(full, filter)
    return filter(full, entry.name) ? [full] : []
  })
}

const relFromGen = target => relative(generatedDir, target).split('\\').join('/')

const resolveSherpaXCFramework = () => {
  const candidates = [
    process.env.NESSIE_SHERPA_XCFRAMEWORK,
    join(repoRoot, '.artifacts/ios-app/derived', SHERPA_RELEASE, 'sherpa_onnx.xcframework'),
    join(homedir(), 'Library/Caches/nessie-ios', SHERPA_RELEASE, 'sherpa_onnx.xcframework'),
    join(mobileDir, 'node_modules/react-native-sherpa-onnx/ios/Frameworks/sherpa_onnx.xcframework'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  if (process.platform !== 'darwin' || noXcodeGen) return null
  const cacheDir = join(repoRoot, '.artifacts/ios-app/derived', SHERPA_RELEASE)
  mkdirSync(cacheDir, { recursive: true })
  const zipPath = join(cacheDir, 'sherpa_onnx.xcframework.zip')
  console.log(`Downloading ${SHERPA_RELEASE} xcframework...`)
  run('curl', ['-fsSL', '-o', zipPath, SHERPA_URL], cacheDir)
  run('ditto', ['-x', '-k', zipPath, cacheDir], cacheDir)
  rmSync(zipPath, { force: true })
  const extracted = join(cacheDir, 'sherpa_onnx.xcframework')
  if (!existsSync(extracted)) {
    throw new Error(`Expected sherpa_onnx.xcframework inside ${cacheDir}`)
  }
  return extracted
}

const readKelpiePodFrameworks = () => {
  const podspec = readFileSync(join(repoRoot, 'vendor/kelpie/core/apple/KelpieBrowser.podspec'), 'utf8')
  const match = podspec.match(/s\.frameworks\s*=\s*\[([^\]]+)\]/)
  if (!match) return ['UIKit', 'SwiftUI', 'AppIntents', 'Accelerate']
  return [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1])
}

const buildAssets = cfg => {
  const assetsDir = join(generatedDir, 'Assets.xcassets')
  mkdirSync(assetsDir, { recursive: true })
  writeFileSync(join(assetsDir, 'Contents.json'), `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n`)
  for (const [setName, imgPath] of [['AppIcon', cfg.iconPath], ['AppIconLight', cfg.iconLightPath]]) {
    const dir = join(assetsDir, `${setName}.appiconset`)
    mkdirSync(dir, { recursive: true })
    copyFileSync(imgPath, join(dir, 'App-Icon-1024x1024@1x.png'))
    writeFileSync(join(dir, 'Contents.json'), `${JSON.stringify({
      images: [{ filename: 'App-Icon-1024x1024@1x.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
      info: { author: 'xcode', version: 1 },
    }, null, 2)}\n`)
  }
  const splashDir = join(assetsDir, 'SplashMark.imageset')
  mkdirSync(splashDir, { recursive: true })
  copyFileSync(cfg.splashMarkPath, join(splashDir, 'splash-mark.png'))
  writeFileSync(join(splashDir, 'Contents.json'), `${JSON.stringify({
    images: [{ filename: 'splash-mark.png', idiom: 'universal' }],
    info: { author: 'xcode', version: 1 },
  }, null, 2)}\n`)

  const rgb = hexToRgb(cfg.splashBg)
  const storyboard = `<?xml version="1.0" encoding="UTF-8"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" toolsVersion="23000" targetRuntime="iOS.CocoaTouch" propertyAccessControl="none" useAutolayout="YES" launchScreen="YES" useTraitCollections="YES" useSafeAreas="YES" colorMatched="YES" initialViewController="01J-lp-oVM">
  <device id="retina6_12" orientation="portrait" appearance="light"/>
  <dependencies><plugIn identifier="com.apple.InterfaceBuilder.IBCocoaTouchPlugin" version="23000"/></dependencies>
  <scenes>
    <scene sceneID="EHf-IW-A2E">
      <objects>
        <viewController id="01J-lp-oVM" sceneMemberID="viewController">
          <view key="view" contentMode="scaleToFill" id="Ze5-6b-2t3">
            <rect key="frame" x="0.0" y="0.0" width="393" height="852"/>
            <autoresizingMask key="autoresizingMask" widthSizable="YES" heightSizable="YES"/>
            <subviews>
              <imageView clipsSubviews="YES" userInteractionEnabled="NO" contentMode="scaleAspectFit" image="SplashMark" translatesAutoresizingMaskIntoConstraints="NO" id="SplashImg">
                <rect key="frame" x="160" y="390" width="${cfg.splashSize}" height="${cfg.splashSize}"/>
                <constraints>
                  <constraint firstAttribute="width" constant="${cfg.splashSize}" id="SplashW"/>
                  <constraint firstAttribute="height" constant="${cfg.splashSize}" id="SplashH"/>
                </constraints>
              </imageView>
            </subviews>
            <viewLayoutGuide key="safeArea" id="6Tk-OE-BBY"/>
            <color key="backgroundColor" red="${rgb.r}" green="${rgb.g}" blue="${rgb.b}" alpha="1" colorSpace="custom" customColorSpace="sRGB"/>
            <constraints>
              <constraint firstItem="SplashImg" firstAttribute="centerX" secondItem="Ze5-6b-2t3" secondAttribute="centerX" id="SplashCX"/>
              <constraint firstItem="SplashImg" firstAttribute="centerY" secondItem="Ze5-6b-2t3" secondAttribute="centerY" id="SplashCY"/>
            </constraints>
          </view>
        </viewController>
        <placeholder placeholderIdentifier="IBFirstResponder" id="iYj-Kq-Ea1" userLabel="First Responder" sceneMemberID="firstResponder"/>
      </objects>
    </scene>
  </scenes>
  <resources><image name="SplashMark" width="${cfg.splashSize}" height="${cfg.splashSize}"/></resources>
</document>
`
  writeFileSync(join(generatedDir, 'LaunchScreen.storyboard'), storyboard)
}

const buildResourcesAndConfig = cfg => {
  const resDir = join(generatedDir, 'Resources')
  const configDir = join(resDir, 'Config')
  const localesDir = join(resDir, 'Locales')
  mkdirSync(configDir, { recursive: true })
  mkdirSync(join(localesDir, 'navigation'), { recursive: true })
  mkdirSync(join(localesDir, 'sign-in'), { recursive: true })
  mkdirSync(join(localesDir, 'native'), { recursive: true })

  run('node', [
    'mobile/scripts/release-notes.mjs', 'ios', 'mobile/modules/nessie-chat/ios/release-notes.generated.json',
  ])
  if (!existsSync(join(mobileDir, 'modules/nessie-chat/ios/ClientsRenderer.generated.js'))) {
    run('node', ['mobile/modules/nessie-chat/renderers/build.mjs'])
  }
  if (!existsSync(join(mobileDir, 'modules/nessie-chat/ios/DrawingRenderer.generated.js'))) {
    run('node', ['mobile/modules/nessie-chat/renderers/build-drawing.mjs'])
  }
  run('pnpm', ['--dir', 'mobile', 'exec', 'tsx', 'ios-app/export-config.ts', resDir])

  copyFileSync(join(mobileDir, 'src/core/theme/palettes.generated.json'), join(configDir, 'palettes.generated.json'))
  copyFileSync(join(repoRoot, 'native/dictation/catalog.json'), join(configDir, 'dictation-catalog.json'))
  copyFileSync(
    join(mobileDir, 'src/components/phone-keyboard-strings.json'),
    join(localesDir, 'phone-keyboard-strings.json'),
  )
  for (const loc of LOCALES) {
    copyFileSync(join(mobileDir, `src/core/navigation/locales/${loc}.json`), join(localesDir, `navigation/${loc}.json`))
    copyFileSync(join(mobileDir, `src/core/sign-in/locales/${loc}.json`), join(localesDir, `sign-in/${loc}.json`))
    copyFileSync(join(mobileDir, `src/i18n/locales/${loc}/native.json`), join(localesDir, `native/${loc}.json`))
  }

  for (const [loc, relPath] of Object.entries(cfg.locales)) {
    const lproj = join(generatedDir, `${loc}.lproj`)
    mkdirSync(lproj, { recursive: true })
    const strings = JSON.parse(readFileSync(resolve(mobileDir, relPath), 'utf8')).ios ?? {}
    const lines = Object.entries(strings).map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)};`)
    writeFileSync(join(lproj, 'InfoPlist.strings'), `${lines.join('\n')}\n`)
  }

  const swiftConfig = `import Foundation

/// Generated by \`mobile/ios-app/generate.mjs\` from \`mobile/app.json\` and \`mobile/variants/\`.
public enum NessieGeneratedConfig {
  public static let \`default\` = AppConfig(
    variant: .${cfg.variantID},
    appName: ${JSON.stringify(cfg.appName)},
    bundleID: ${JSON.stringify(cfg.bundleID)},
    scheme: ${JSON.stringify(cfg.scheme)},
    appGroup: ${JSON.stringify(cfg.appGroup)},
    apiOrigin: ${JSON.stringify(cfg.apiOrigin)},
    adminURL: ${JSON.stringify(cfg.adminURL)},
    authCallbackURL: ${JSON.stringify(`${cfg.scheme}://auth/callback`)},
    consentCallbackURL: ${JSON.stringify(`${cfg.scheme}://connector/callback`)},
    usageEndpoint: ${JSON.stringify(cfg.usageEndpoint)},
    guidesURL: ${JSON.stringify(cfg.guidesURL)},
    version: ${JSON.stringify(cfg.version)},
    buildNumber: ${JSON.stringify(cfg.buildNumber)},
    chrome: AppConfig.VariantChrome(
      paper: ${JSON.stringify(cfg.chrome.paper)},
      ink: ${JSON.stringify(cfg.chrome.ink)},
      muted: ${JSON.stringify(cfg.chrome.muted)},
      accent: ${JSON.stringify(cfg.chrome.accent)},
      accentStrong: ${JSON.stringify(cfg.chrome.accentStrong)}
    )
  )
}
`
  writeFileSync(join(generatedDir, 'NessieAppConfig.generated.swift'), swiftConfig)

  const headersDir = join(generatedDir, 'Headers')
  mkdirSync(headersDir, { recursive: true })
  writeFileSync(join(headersDir, 'NessieDictationCore.h'), [
    '#import <Foundation/Foundation.h>',
    '#import "NDStorage.h"',
    '#import "NDHermesMemory.h"',
    '#import "NDSherpaEngine.h"',
    '',
  ].join('\n'))
}

const buildPlistsAndKeyboard = cfg => {
  const infoPlist = {
    CFBundleDevelopmentRegion: 'en-GB',
    CFBundleDisplayName: cfg.appName,
    CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: '$(PRODUCT_NAME)',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: cfg.version,
    CFBundleVersion: cfg.buildNumber,
    LSRequiresIPhoneOS: true,
    UILaunchStoryboardName: 'LaunchScreen',
    UIRequiresFullScreen: false,
    UIViewControllerBasedStatusBarAppearance: true,
    UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'],
    'UISupportedInterfaceOrientations~ipad': [
      'UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown',
      'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight',
    ],
    CFBundleURLTypes: [
      { CFBundleURLName: cfg.bundleID, CFBundleURLSchemes: [cfg.scheme, 'nessie-dictation'] },
    ],
    UIApplicationSceneManifest: {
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
    },
    NessieDictationAppGroup: cfg.appGroup,
    ...cfg.baseInfoPlist,
    ...cfg.baseUsageCopy,
  }
  writeFileSync(join(generatedDir, 'Info.plist'), toPlistXml(infoPlist))

  const entitlements = {
    'com.apple.security.application-groups': [cfg.appGroup],
    'com.apple.developer.associated-domains': cfg.associatedDomains,
    'com.apple.developer.icloud-container-identifiers': ['iCloud.com.unlikeotherai.dictation'],
    'com.apple.developer.ubiquity-container-identifiers': ['iCloud.com.unlikeotherai.dictation'],
    'com.apple.developer.icloud-services': ['CloudDocuments'],
  }
  writeFileSync(join(generatedDir, `${cfg.projectName}.entitlements`), toPlistXml(entitlements))
  writeFileSync(join(generatedDir, 'PrivacyInfo.xcprivacy'), toPlistXml(cfg.privacyManifest))

  let hasFirebasePlist = false
  if (existsSync(cfg.googleServicesFile)) {
    copyFileSync(cfg.googleServicesFile, join(generatedDir, 'GoogleService-Info.plist'))
    hasFirebasePlist = true
  }

  const kbDir = join(generatedDir, 'NessieDictationKeyboard')
  mkdirSync(kbDir, { recursive: true })
  const dictSource = join(mobileDir, 'modules/nessie-dictation')
  for (const [src, dst] of [
    [join(dictSource, 'keyboard-ios/DictationKeyboard.swift'), 'DictationKeyboard.swift'],
    [join(dictSource, 'keyboard-ios/KeyboardKeys.swift'), 'KeyboardKeys.swift'],
    [join(dictSource, 'ios/KeyboardHandoff.swift'), 'KeyboardHandoff.swift'],
  ]) {
    copyFileSync(src, join(kbDir, dst))
  }
  for (const loc of KEYBOARD_LOCALES) {
    cpSync(join(dictSource, `keyboard-ios/${loc}.lproj`), join(kbDir, `${loc}.lproj`), { recursive: true })
  }
  writeFileSync(join(kbDir, 'Info.plist'), toPlistXml({
    CFBundleDisplayName: 'Nessie Dictation',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
    CFBundleName: 'NessieDictationKeyboard',
    CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundlePackageType: 'XPC!',
    CFBundleShortVersionString: cfg.version,
    CFBundleVersion: cfg.buildNumber,
    NessieDictationAppGroup: cfg.appGroup,
    NessieDictationScheme: cfg.scheme,
    NSExtension: {
      NSExtensionPointIdentifier: 'com.apple.keyboard-service',
      NSExtensionPrincipalClass: '$(PRODUCT_MODULE_NAME).DictationKeyboard',
      NSExtensionAttributes: {
        IsASCIICapable: true, PrefersRightToLeft: false, PrimaryLanguage: 'en-GB', RequestsOpenAccess: true,
      },
    },
  }))
  writeFileSync(join(kbDir, 'Keyboard.entitlements'), toPlistXml({
    'com.apple.security.application-groups': [cfg.appGroup],
  }))

  return { hasFirebasePlist }
}

const collectChatBundleResources = () => {
  const chatIos = join(mobileDir, 'modules/nessie-chat/ios')
  const matched = [
    ...walkFiles(chatIos, (full, name) => {
      const rel = relative(chatIos, full).split('\\').join('/')
      if (name.endsWith('.xcstrings')) {
        return !rel.includes('/') || rel.startsWith('Clients/') || rel.startsWith('RequiredApps/')
      }
      if (['release-notes.generated.json', 'ClientsRenderer.generated.js',
        'DrawingRenderer.generated.js', 'Emoji.json', 'Emoji-LICENSE.txt'].includes(rel)) return true
      if (rel.startsWith('FamilyArt/') && name.endsWith('.webp')) return true
      if (rel.startsWith('BrowserArt/') && name.endsWith('.png')) return true
      if (rel.startsWith('PortraitStyles/') && name.endsWith('.webp')) return true
      return false
    }),
  ].sort()
  return matched.map(file => ({ path: relFromGen(file), buildPhase: 'resources' }))
}

const collectKelpieBundleResources = () => {
  const kelpieApple = join(repoRoot, 'vendor/kelpie/core/apple')
  const kelpieLicenses = join(repoRoot, 'vendor/kelpie/core/native/licenses')
  const kelpieNativeRes = join(repoRoot, 'vendor/kelpie/core/native/resources')
  const tapMarker = join(repoRoot, 'vendor/kelpie/assets/tap-marker.js')
  const items = []
  const assetsCatalog = join(kelpieApple, 'shared/BrowserAssets.xcassets')
  if (existsSync(assetsCatalog)) items.push({ path: relFromGen(assetsCatalog), buildPhase: 'resources' })
  if (existsSync(tapMarker)) items.push({ path: relFromGen(tapMarker), buildPhase: 'resources' })
  for (const dir of [join(kelpieApple, 'shared/Resources'), kelpieLicenses, kelpieNativeRes]) {
    for (const file of walkFiles(dir)) {
      if (basename(file) === '.DS_Store') continue
      items.push({ path: relFromGen(file), buildPhase: 'resources' })
    }
  }
  return items
}

const buildProjectSpec = (cfg, { hasFirebasePlist, sherpaPath }) => {
  const a2ui = JSON.parse(readFileSync(join(mobileDir, 'modules/nessie-chat/a2ui-package.json'), 'utf8'))
  const kelpieFrameworks = readKelpiePodFrameworks()
  const staticFrameworkSettings = {
    MACH_O_TYPE: 'staticlib',
    DEFINES_MODULE: 'YES',
    SKIP_INSTALL: 'YES',
    GENERATE_INFOPLIST_FILE: 'YES',
  }

  const sherpaDep = sherpaPath ? [{ framework: relFromGen(sherpaPath), embed: false, link: true }] : []
  const sherpaCompileDep = sherpaPath ? [{ framework: relFromGen(sherpaPath), embed: false, link: false }] : []

  const appSources = [
    { path: '../Sources', excludes: ['**/*.md'] },
    { path: 'NessieAppConfig.generated.swift' },
    { path: 'Assets.xcassets', buildPhase: 'resources' },
    { path: 'LaunchScreen.storyboard', buildPhase: 'resources' },
    { path: 'PrivacyInfo.xcprivacy', buildPhase: 'resources' },
    { path: 'Resources/Config', buildPhase: 'resources', type: 'folder' },
    { path: 'Resources/PageHelp', buildPhase: 'resources', type: 'folder' },
    { path: 'Resources/Locales', buildPhase: 'resources', type: 'folder' },
    ...Object.keys(cfg.locales).map(loc => ({ path: `${loc}.lproj/InfoPlist.strings`, buildPhase: 'resources' })),
    ...(hasFirebasePlist ? [{ path: 'GoogleService-Info.plist', buildPhase: 'resources' }] : []),
  ]

  const targets = {
    NessieChatStrings: {
      type: 'bundle',
      platform: 'iOS',
      sources: collectChatBundleResources(),
      settings: {
        base: {
          PRODUCT_NAME: 'NessieChatStrings',
          PRODUCT_BUNDLE_IDENTIFIER: `${cfg.bundleID}.chat-strings`,
          GENERATE_INFOPLIST_FILE: 'YES',
          CODE_SIGNING_ALLOWED: 'NO',
        },
      },
    },
    KelpieBrowserResources: {
      type: 'bundle',
      platform: 'iOS',
      sources: collectKelpieBundleResources(),
      settings: {
        base: {
          PRODUCT_NAME: 'KelpieBrowserResources',
          PRODUCT_BUNDLE_IDENTIFIER: `${cfg.bundleID}.kelpie-resources`,
          GENERATE_INFOPLIST_FILE: 'YES',
          CODE_SIGNING_ALLOWED: 'NO',
        },
      },
    },
    NessieSession: {
      type: 'framework',
      platform: 'iOS',
      sources: [{ path: '../../modules/nessie-session/ios', includes: ['*.swift'] }],
      dependencies: [{ sdk: 'Security.framework' }],
      settings: { base: staticFrameworkSettings },
    },
    NessieVoiceCall: {
      type: 'framework',
      platform: 'iOS',
      sources: [{ path: '../../modules/nessie-voice-call/ios', includes: ['**/*.{swift,h,m,mm,hpp,cpp}'] }],
      dependencies: [
        { sdk: 'CallKit.framework' },
        { sdk: 'AVFoundation.framework' },
        { package: 'WebRTC', product: 'WebRTC' },
      ],
      settings: { base: { ...staticFrameworkSettings, SWIFT_COMPILATION_MODE: 'wholemodule' } },
    },
    NessieChat: {
      type: 'framework',
      platform: 'iOS',
      sources: [{ path: '../../modules/nessie-chat/ios', includes: ['**/*.swift'] }],
      dependencies: [
        { target: 'NessieSession', embed: false },
        { target: 'NessieVoiceCall', embed: false },
        { package: 'NessieUI', product: 'NessieUI' },
        { package: 'NessieFamilyUI', product: 'NessieFamilyUI' },
        { package: 'A2UI', product: 'A2UISwiftCore' },
        { package: 'A2UI', product: 'A2UISwiftUI' },
        { package: 'A2UI', product: 'BasicCatalogSwiftUI' },
      ],
      settings: { base: staticFrameworkSettings },
    },
    NessieDictationCore: {
      type: 'framework',
      platform: 'iOS',
      sources: [
        { path: 'Headers/NessieDictationCore.h', headerVisibility: 'public' },
        { path: '../../modules/nessie-dictation/ios/NDStorage.h', headerVisibility: 'public' },
        { path: '../../modules/nessie-dictation/ios/NDHermesMemory.h', headerVisibility: 'public' },
        { path: '../../modules/nessie-dictation/ios/NDSherpaEngine.h', headerVisibility: 'public' },
        { path: '../../modules/nessie-dictation/ios', includes: ['*.{swift,mm,cpp}'] },
      ],
      dependencies: [
        ...sherpaCompileDep,
        { sdk: 'AVFoundation.framework' },
        { sdk: 'AudioToolbox.framework' },
        { sdk: 'Accelerate.framework' },
        { sdk: 'CoreML.framework' },
        { sdk: 'libsqlite3.tbd' },
        { sdk: 'libc++.tbd' },
      ],
      settings: {
        base: {
          ...staticFrameworkSettings,
          CLANG_CXX_LANGUAGE_STANDARD: 'c++17',
          HEADER_SEARCH_PATHS: [
            '$(inherited)',
            '$(SRCROOT)/../../../native/dictation/core/include',
            '$(SRCROOT)/Headers',
          ],
        },
      },
    },
    KelpieBrowser: {
      type: 'framework',
      platform: 'iOS',
      sources: [
        { path: '../../../vendor/kelpie/core/apple/ios', includes: ['**/*.swift'] },
        { path: '../../../vendor/kelpie/core/apple/shared', includes: ['**/*.swift'] },
        { path: '../../../vendor/kelpie/core/apple/Native/KelpieNative.h', headerVisibility: 'private' },
      ],
      preBuildScripts: [{
        name: 'Build Kelpie native core',
        script: [
          'export PODS_TARGET_SRCROOT="$SRCROOT/../../../vendor/kelpie/core/apple"',
          'export PODS_CONFIGURATION_BUILD_DIR="$CONFIGURATION_BUILD_DIR"',
          'bash "$PODS_TARGET_SRCROOT/build-pod-native.sh"',
        ].join('\n'),
        outputFiles: ['$(CONFIGURATION_BUILD_DIR)/KelpieBrowser/Native/libKelpieNative.a'],
        basedOnDependencyAnalysis: false,
      }],
      dependencies: [
        ...kelpieFrameworks.map(fw => ({ sdk: `${fw}.framework` })),
        { sdk: 'libc++.tbd' },
      ],
      settings: {
        base: {
          ...staticFrameworkSettings,
          ENABLE_USER_SCRIPT_SANDBOXING: 'NO',
          HEADER_SEARCH_PATHS: ['$(inherited)', '$(SRCROOT)/../../../vendor/kelpie/core/native/core-protocol/include'],
          SWIFT_INCLUDE_PATHS: ['$(inherited)', '$(SRCROOT)/../../../vendor/kelpie/core/apple/Native'],
          LIBRARY_SEARCH_PATHS: ['$(inherited)', '$(CONFIGURATION_BUILD_DIR)/KelpieBrowser/Native'],
        },
      },
    },
    NessieKelpieHost: {
      type: 'framework',
      platform: 'iOS',
      sources: [
        ...['Controller', 'Grant', 'Session', 'Transport', 'IOSHost', 'IOSPresentation'].map(part => ({
          path: `../../../native/kelpie/apple/NessieKelpie${part}.swift`,
        })),
        { path: '../../modules/nessie-kelpie/ios/EarlierPage.swift' },
      ],
      dependencies: [
        { target: 'KelpieBrowser', embed: false },
        { sdk: 'UIKit.framework' },
        { sdk: 'SwiftUI.framework' },
      ],
      settings: { base: staticFrameworkSettings },
    },
    NessieImmersive: {
      type: 'framework',
      platform: 'iOS',
      sources: [{ path: '../../modules/nessie-immersive/ios', includes: ['*.swift'] }],
      settings: { base: staticFrameworkSettings },
    },
    NessieAppIcon: {
      type: 'framework',
      platform: 'iOS',
      sources: [{ path: '../../modules/nessie-app-icon/ios', includes: ['**/*.swift'] }],
      settings: { base: staticFrameworkSettings },
    },
    NessieComputerLink: {
      type: 'framework',
      platform: 'iOS',
      sources: [{ path: '../../modules/nessie-phone-keyboard/ios', includes: ['*.swift'] }],
      settings: { base: staticFrameworkSettings },
    },
    NessieDictationKeyboard: {
      type: 'app-extension',
      platform: 'iOS',
      sources: [
        { path: 'NessieDictationKeyboard/DictationKeyboard.swift' },
        { path: 'NessieDictationKeyboard/KeyboardKeys.swift' },
        { path: 'NessieDictationKeyboard/KeyboardHandoff.swift' },
        ...KEYBOARD_LOCALES.map(loc => ({
          path: `NessieDictationKeyboard/${loc}.lproj/Localizable.strings`, buildPhase: 'resources',
        })),
      ],
      settings: {
        base: {
          PRODUCT_NAME: 'NessieDictationKeyboard',
          PRODUCT_BUNDLE_IDENTIFIER: `${cfg.bundleID}.dictation-keyboard`,
          INFOPLIST_FILE: 'NessieDictationKeyboard/Info.plist',
          CODE_SIGN_ENTITLEMENTS: 'NessieDictationKeyboard/Keyboard.entitlements',
          GENERATE_INFOPLIST_FILE: 'NO',
          APPLICATION_EXTENSION_API_ONLY: 'YES',
          DEVELOPMENT_TEAM: cfg.teamID,
          CODE_SIGN_STYLE: 'Automatic',
          TARGETED_DEVICE_FAMILY: '1,2',
        },
      },
    },
    [cfg.projectName]: {
      type: 'application',
      platform: 'iOS',
      sources: appSources,
      dependencies: [
        { target: 'NessieSession', embed: false },
        { target: 'NessieVoiceCall', embed: false },
        { target: 'NessieChat', embed: false },
        { target: 'NessieDictationCore', embed: false },
        { target: 'KelpieBrowser', embed: false },
        { target: 'NessieKelpieHost', embed: false },
        { target: 'NessieImmersive', embed: false },
        { target: 'NessieAppIcon', embed: false },
        { target: 'NessieComputerLink', embed: false },
        { target: 'NessieChatStrings', embed: false, link: false, copy: { destination: 'resources' } },
        { target: 'KelpieBrowserResources', embed: false, link: false, copy: { destination: 'resources' } },
        { target: 'NessieDictationKeyboard', embed: true },
        ...sherpaDep,
        { package: 'NessieUI', product: 'NessieUI' },
        { package: 'NessieFamilyUI', product: 'NessieFamilyUI' },
        { package: 'A2UI', product: 'A2UISwiftCore' },
        { package: 'A2UI', product: 'A2UISwiftUI' },
        { package: 'A2UI', product: 'BasicCatalogSwiftUI' },
        { package: 'WebRTC', product: 'WebRTC' },
        { package: 'Firebase', product: 'FirebaseCore' },
        { package: 'Firebase', product: 'FirebaseCrashlytics' },
        { sdk: 'SafariServices.framework' },
        { sdk: 'AuthenticationServices.framework' },
        { sdk: 'UserNotifications.framework' },
        { sdk: 'AVFoundation.framework' },
        { sdk: 'AudioToolbox.framework' },
        { sdk: 'Accelerate.framework' },
        { sdk: 'CoreML.framework' },
        { sdk: 'CallKit.framework' },
        { sdk: 'Security.framework' },
        { sdk: 'libsqlite3.tbd' },
        { sdk: 'libc++.tbd' },
      ],
      settings: {
        base: {
          PRODUCT_NAME: cfg.projectName,
          PRODUCT_BUNDLE_IDENTIFIER: cfg.bundleID,
          INFOPLIST_FILE: 'Info.plist',
          CODE_SIGN_ENTITLEMENTS: `${cfg.projectName}.entitlements`,
          GENERATE_INFOPLIST_FILE: 'NO',
          ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
          ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES: 'AppIconLight',
          DEVELOPMENT_TEAM: cfg.teamID,
          CODE_SIGN_STYLE: 'Automatic',
          TARGETED_DEVICE_FAMILY: '1,2',
          ENABLE_USER_SCRIPT_SANDBOXING: 'NO',
          LIBRARY_SEARCH_PATHS: ['$(inherited)', '$(CONFIGURATION_BUILD_DIR)/KelpieBrowser/Native'],
          OTHER_LDFLAGS: ['$(inherited)', '-ObjC', '-lKelpieNative', '-lsqlite3', '-lc++'],
        },
      },
    },
    NessieAppCoreTests: {
      type: 'bundle.unit-test',
      platform: 'iOS',
      sources: [{ path: '../Tests' }],
      dependencies: [{ target: cfg.projectName }],
      settings: {
        base: {
          PRODUCT_BUNDLE_IDENTIFIER: `${cfg.bundleID}.tests`,
          GENERATE_INFOPLIST_FILE: 'YES',
          TEST_HOST: `$(BUILT_PRODUCTS_DIR)/${cfg.projectName}.app/$(BUNDLE_EXECUTABLE_FOLDER_PATH)/${cfg.projectName}`,
          BUNDLE_LOADER: '$(TEST_HOST)',
        },
      },
    },
  }

  return {
    name: cfg.projectName,
    options: {
      bundleIdPrefix: posix.dirname(cfg.bundleID.replaceAll('.', '/')).replaceAll('/', '.'),
      deploymentTarget: { iOS: '17.0' },
      xcodeVersion: '16.0',
      createIntermediateGroups: true,
      defaultConfig: 'Release',
    },
    settings: {
      base: {
        IPHONEOS_DEPLOYMENT_TARGET: '17.0',
        SWIFT_VERSION: '5.9',
        MARKETING_VERSION: cfg.version,
        CURRENT_PROJECT_VERSION: cfg.buildNumber,
        CLANG_ENABLE_MODULES: 'YES',
      },
    },
    packages: {
      NessieUI: { path: '../../../packages/mobile-ui' },
      NessieFamilyUI: { path: '../../../packages/family-ui' },
      A2UI: { url: a2ui.url, revision: a2ui.plugin.fingerprint },
      WebRTC: { url: WEBRTC_SPM_URL, exactVersion: WEBRTC_SPM_VERSION },
      Firebase: { url: FIREBASE_SPM_URL, exactVersion: FIREBASE_SPM_VERSION },
    },
    targets,
    schemes: {
      [cfg.projectName]: {
        build: { targets: { [cfg.projectName]: 'all', NessieAppCoreTests: ['test'] } },
        test: { targets: ['NessieAppCoreTests'] },
      },
    },
  }
}

const main = () => {
  const cfg = resolveVariantConfig()
  rmSync(generatedDir, { recursive: true, force: true })
  mkdirSync(generatedDir, { recursive: true })
  buildAssets(cfg)
  buildResourcesAndConfig(cfg)
  const { hasFirebasePlist } = buildPlistsAndKeyboard(cfg)
  const sherpaPath = resolveSherpaXCFramework()
  const spec = buildProjectSpec(cfg, { hasFirebasePlist, sherpaPath })
  writeFileSync(join(generatedDir, 'project.yml'), `${toYaml(spec)}\n`)
  console.log(`Generated ${cfg.projectName} spec (${cfg.bundleID}, api=${cfg.apiOrigin})`)
  if (!noXcodeGen) {
    const xcodegen = process.env.XCODEGEN || (existsSync('/Users/dictator/.homebrew/bin/xcodegen')
      ? '/Users/dictator/.homebrew/bin/xcodegen' : 'xcodegen')
    run(xcodegen, ['generate', '--spec', join(generatedDir, 'project.yml'), '--project', generatedDir], generatedDir)
  }
}

main()
