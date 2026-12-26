// Writes the XcodeGen project: an app that starts live progress on itself, and the widget extension as the real app
// builds it, from the module's own list of files. The project is not committed.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MODULE = '../../modules/nessie-live-progress'
const here = name => fileURLToPath(new URL(name, import.meta.url))
const widget = JSON.parse(readFileSync(here(`${MODULE}/widget-ios/sources.json`), 'utf8'))
const SCHEME = 'nessie-live-progress-probe'
const base = { SWIFT_VERSION: '5.9', TARGETED_DEVICE_FAMILY: '1,2', CODE_SIGN_IDENTITY: '-', CODE_SIGN_STYLE: 'Manual' }

writeFileSync(here('project.json'), JSON.stringify({
  name: 'LiveProgressProbe',
  options: { bundleIdPrefix: 'works.nessie', deploymentTarget: { iOS: '17.0' } },
  packages: { NessieUI: { path: '../../../packages/mobile-ui' } },
  targets: {
    LiveProgressProbe: {
      type: 'application', platform: 'iOS',
      sources: ['App', ...['NessieLiveProgressAttributes', 'LiveProgressCenter', 'LiveProgressReports']
        .map(name => `${MODULE}/ios/${name}.swift`)],
      dependencies: [{ package: 'NessieUI', product: 'NessieUI' }, { target: 'NessieLiveProgressWidget' }],
      info: { path: '.artifacts/App.plist', properties: {
        CFBundleDisplayName: 'Live progress probe', UILaunchScreen: {}, NSSupportsLiveActivities: true,
        NSSupportsLiveActivitiesFrequentUpdates: true, NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
        CFBundleURLTypes: [{ CFBundleURLSchemes: [SCHEME] }],
      } },
      settings: { base: { ...base, PRODUCT_BUNDLE_IDENTIFIER: 'works.nessie.liveprogressprobe' } },
    },
    NessieLiveProgressWidget: {
      type: 'app-extension', platform: 'iOS',
      // XcodeGen drops a language folder named on its own, so the words come in with the folder they live in.
      sources: [...widget.map(file => `${MODULE}/${file}`),
        { path: `${MODULE}/widget-ios`, excludes: ['*.swift', '*.json'] }],
      info: { path: '.artifacts/Widget.plist', properties: {
        CFBundleDisplayName: 'Nessie', NessieAppScheme: SCHEME,
        NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
      } },
      settings: { base: { ...base, PRODUCT_BUNDLE_IDENTIFIER: 'works.nessie.liveprogressprobe.live-progress',
        APPLICATION_EXTENSION_API_ONLY: 'YES' } },
    },
  },
}, null, 2))
