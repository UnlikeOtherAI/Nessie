// Builds the whole iOS app for the simulator with its JavaScript inside, against the loopback fixture of
// `tablet-native/server.mjs`. `ios-module/run.mjs` only compiles the Swift; this links every module and pod.
// The installed packages come first: `mobile-ios-app` in builderella.toml runs it.
// NESSIE_APP_VARIANT=family builds Nessie Family instead, signing in to the example family server
// (docs/testing/focused-gates/family-native.md).
//
//   node mobile/test/ios-app/build-simulator.mjs   writes .artifacts/ios-app/Nessie.app.zip
//                                                  or .artifacts/ios-app/NessieFamily.app.zip
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const mobile = join(root, 'mobile')
const out = join(root, '.artifacts/ios-app')
const variant = createRequire(import.meta.url)('../../variants').resolveAppVariant()
const name = variant ? variant.name.replaceAll(' ', '') : 'Nessie'
const origin = variant ? 'http://127.0.0.1:6533' : 'http://127.0.0.1:6517'
const services = join(mobile, variant?.iosGoogleServicesFile ?? 'GoogleService-Info.plist')

// The Firebase file is private and stays out of Git. One of the right shape lets the app start.
if (!existsSync(services)) {
  const values = {
    API_KEY: 'A' + '0'.repeat(38), BUNDLE_ID: variant?.bundleIdentifier ?? 'com.unlikeotherai.nessie', GCM_SENDER_ID: '100000000000',
    GOOGLE_APP_ID: '1:100000000000:ios:0000000000000000', PLIST_VERSION: '1', PROJECT_ID: 'local-simulator',
    STORAGE_BUCKET: 'local-simulator.invalid',
  }
  const rows = Object.entries(values).map(([key, value]) => `<key>${key}</key><string>${value}</string>`)
  writeFileSync(services, `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${rows.join('')}</dict></plist>\n`)
}

// CocoaPods stops at paths it reads as ASCII, so the locale is set here.
const env = {
  ...process.env, CI: '1', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', NODE_ENV: 'production',
  SENTRY_DISABLE_AUTO_UPLOAD: 'true', EXPO_PUBLIC_ADMIN_URL: origin, EXPO_PUBLIC_CHAT_API_ORIGIN: origin,
}
const run = (command, args, cwd) => {
  const { error, status } = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status || 1)
}

mkdirSync(out, { recursive: true })
const derived = join(out, 'derived')
const rootStamp = join(derived, '.build-root')
if (existsSync(derived) && (!existsSync(rootStamp) || readFileSync(rootStamp, 'utf8') !== root)) {
  // DerivedData module caches and XCBuildData bake in absolute paths; drop them when Bella
  // restores the cache into a new work directory while keeping SourcePackages intact.
  for (const stale of ['ModuleCache.noindex', 'SDKStatCaches.noindex', 'Build']) {
    rmSync(join(derived, stale), { recursive: true, force: true })
  }
}
mkdirSync(derived, { recursive: true })
writeFileSync(rootStamp, root)
run('pnpm', ['exec', 'expo', 'prebuild', '--clean', '--platform', 'ios', '--no-install'], mobile)
run('pod', ['install'], join(mobile, 'ios'))
// Ad-hoc signing stays on: an unsigned app cannot open the Keychain, where the sign-in is stored.
run('xcodebuild', ['-workspace', `${name}.xcworkspace`, '-scheme', name, '-configuration', 'Release',
  '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', derived, '-jobs', '2', '-quiet',
  // The app's screens are one module of 1,400 files. Compiled as a whole it takes more memory than a shared Mac has.
  'SWIFT_COMPILATION_MODE=singlefile',
  'ARCHS=arm64', 'ONLY_ACTIVE_ARCH=NO', 'CODE_SIGN_IDENTITY=-', 'CODE_SIGN_STYLE=Manual', 'DEVELOPMENT_TEAM=',
  'PROVISIONING_PROFILE_SPECIFIER=', 'COMPILER_INDEX_STORE_ENABLE=NO', 'build'], join(mobile, 'ios'))
run('ditto', ['-c', '-k', '--keepParent', join(out, `derived/Build/Products/Release-iphonesimulator/${name}.app`),
  join(out, `${name}.app.zip`)], root)
