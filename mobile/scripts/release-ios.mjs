// Builds the App Store version of the iOS app on a Mac and uploads it to TestFlight. Nobody signs in to Apple:
// the team's App Store Connect key does it (docs/publishing-apple-testflight.md#upload-from-the-command-line).
//
//   node mobile/scripts/release-ios.mjs build    writes .artifacts/ios-release/export/Nessie.ipa; on the fleet it is
//                                                the recipe `mobile-ios-release`
//   node mobile/scripts/release-ios.mjs upload   uploads it, waits for Apple and gives it to the internal testers
import { spawnSync } from 'node:child_process'
import { createPrivateKey, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const mobile = join(root, 'mobile')
const out = join(root, '.artifacts/ios-release')
const archive = join(out, 'Nessie.xcarchive')
const ipa = join(out, 'export/Nessie.ipa')
const app = JSON.parse(readFileSync(join(mobile, 'app.json'), 'utf8')).expo
const { ascAppId } = JSON.parse(readFileSync(join(mobile, 'eas.json'), 'utf8')).submit.production.ios
const { appleTeamId: team, bundleIdentifier: bundle, buildNumber } = app.ios
const keyboard = `${bundle}.dictation-keyboard`
const liveProgress = `${bundle}.live-progress`

const need = name => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
const run = (command, args, cwd = root, env = process.env) => {
  const { error, status } = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) throw new Error(`${command} ${args[0]} ended with ${status}`)
}

/** Each target is signed with its own profile, which one setting for the whole build cannot say. */
function signManually(profiles) {
  const project = join(mobile, 'ios/Nessie.xcodeproj/project.pbxproj')
  let source = readFileSync(project, 'utf8')
  for (const [identifier, profile] of Object.entries(profiles)) {
    let changed = 0
    const own = new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = "?${identifier.replaceAll('.', '\\.')}"?;`)
    source = source.replace(/\n\t\t[0-9A-F]{24}\b[^\n]* = \{\n[\s\S]*?\n\t\t\};/g, block => {
      if (!own.test(block) || !block.includes('\t\t\tname = Release;')) return block
      changed += 1
      const kept = block.split('\n').filter(line =>
        !/^\s*"?(CODE_SIGN_STYLE|CODE_SIGN_IDENTITY|PROVISIONING_PROFILE|DEVELOPMENT_TEAM)/.test(line)).join('\n')
      return kept.replace('buildSettings = {\n', `buildSettings = {
\t\t\t\tCODE_SIGN_STYLE = Manual;
\t\t\t\tCODE_SIGN_IDENTITY = "Apple Distribution";
\t\t\t\t"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution";
\t\t\t\tDEVELOPMENT_TEAM = ${team};
\t\t\t\tPROVISIONING_PROFILE_SPECIFIER = "${profile}";\n`)
    })
    if (changed !== 1) throw new Error(`Expected one Release configuration of ${identifier}, found ${changed}`)
  }
  writeFileSync(project, source)
  const entitlements = join(mobile, 'ios/Nessie/Nessie.entitlements')
  run('plutil', ['-replace', 'aps-environment', '-string', 'production', entitlements])
}

function build() {
  const services = join(mobile, 'GoogleService-Info.plist')
  const given = process.env.NESSIE_GOOGLE_SERVICE_INFO_BASE64
  if (given) writeFileSync(services, Buffer.from(given, 'base64'))
  if (!existsSync(services)) throw new Error('Put GoogleService-Info.plist in mobile/')
  const profiles = {
    [bundle]: need('NESSIE_IOS_PROFILE'), [keyboard]: need('NESSIE_IOS_KEYBOARD_PROFILE'),
    [liveProgress]: need('NESSIE_IOS_LIVE_PROGRESS_PROFILE'),
  }
  rmSync(archive, { recursive: true, force: true })
  rmSync(join(out, 'export'), { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const env = {
    ...process.env, CI: '1', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', NODE_ENV: 'production',
    SENTRY_DISABLE_AUTO_UPLOAD: 'true', EXPO_PUBLIC_RELEASE_CHANNEL: 'store',
    EXPO_PUBLIC_SENTRY_DSN: need('EXPO_PUBLIC_SENTRY_DSN'),
  }
  // Without them the app speaks to production.
  delete env.EXPO_PUBLIC_ADMIN_URL
  delete env.EXPO_PUBLIC_CHAT_API_ORIGIN
  run('pnpm', ['run', 'build:packages'], mobile, env)
  run('pnpm', ['exec', 'expo', 'prebuild', '--clean', '--platform', 'ios', '--no-install'], mobile, env)
  signManually(profiles)
  run('pod', ['install'], join(mobile, 'ios'), env)
  run('xcodebuild', ['-workspace', 'Nessie.xcworkspace', '-scheme', 'Nessie', '-configuration', 'Release',
    '-destination', 'generic/platform=iOS', '-archivePath', archive, '-derivedDataPath', join(out, 'derived'),
    // As in test/ios-app/build-simulator.mjs: compiled as a whole, the screens take more memory than a shared Mac has.
    '-jobs', '2', '-quiet', 'SWIFT_COMPILATION_MODE=singlefile', 'COMPILER_INDEX_STORE_ENABLE=NO', 'archive'],
  join(mobile, 'ios'), env)
  const options = join(out, 'ExportOptions.plist')
  const rows = Object.entries(profiles).map(([id, name]) => `<key>${id}</key><string>${name}</string>`).join('')
  writeFileSync(options, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string><key>teamID</key><string>${team}</string>
<key>signingStyle</key><string>manual</string><key>signingCertificate</key><string>Apple Distribution</string>
<key>provisioningProfiles</key><dict>${rows}</dict>
<key>iCloudContainerEnvironment</key><string>Production</string>
<key>manageAppVersionAndBuildNumber</key><false/><key>uploadSymbols</key><true/>
</dict></plist>
`)
  run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', options,
    '-exportPath', join(out, 'export')])
  const made = readdirSync(join(out, 'export')).filter(name => name.endsWith('.ipa'))
  console.log(`Built ${app.version} (${buildNumber}): ${made.join(', ')}`)
}

/** One request to App Store Connect, with a token that lives for ten minutes. */
async function connect(path, method = 'GET', body) {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: need('APP_STORE_CONNECT_API_ISSUER_ID'), iat: now, exp: now + 600, aud: 'appstoreconnect-v1' }
  const words = `${part({ alg: 'ES256', kid: need('APP_STORE_CONNECT_API_KEY_ID'), typ: 'JWT' })}.${part(claims)}`
  const key = createPrivateKey(readFileSync(need('APP_STORE_CONNECT_API_KEY_PATH')))
  const signature = sign('sha256', Buffer.from(words), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  const answer = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${words}.${signature}`, ...(body && { 'content-type': 'application/json' }) },
  })
  const text = await answer.text()
  if (!answer.ok) throw new Error(`App Store Connect answered ${answer.status}: ${text.slice(0, 800)}`)
  return text ? JSON.parse(text) : null
}

async function upload() {
  const group = process.env.NESSIE_IOS_BETA_GROUP ?? 'Nessie Internal'
  const key = ['--apiKey', need('APP_STORE_CONNECT_API_KEY_ID'), '--apiIssuer', need('APP_STORE_CONNECT_API_ISSUER_ID')]
  const env = { ...process.env, API_PRIVATE_KEYS_DIR: join(need('APP_STORE_CONNECT_API_KEY_PATH'), '..') }
  for (const step of ['--validate-app', '--upload-app']) {
    run('xcrun', ['altool', step, '-f', ipa, '-t', 'ios', ...key], root, env)
  }
  const query = `/v1/builds?filter[app]=${ascAppId}&filter[version]=${buildNumber}`
    + `&filter[preReleaseVersion.version]=${app.version}`
  let build
  while (build?.attributes.processingState !== 'VALID') {
    if (build && build.attributes.processingState !== 'PROCESSING') {
      throw new Error(`Apple says the build is ${build.attributes.processingState}`)
    }
    await sleep(30_000)
    build = (await connect(query)).data[0]
    console.log(`Apple: ${build?.attributes.processingState ?? 'not listed yet'}`)
  }
  const groups = (await connect(`/v1/betaGroups?filter[app]=${ascAppId}&limit=50`)).data
  const chosen = groups.find(({ attributes }) => attributes.name === group)
  if (!chosen) throw new Error(`There is no beta group named ${group}`)
  await connect(`/v1/betaGroups/${chosen.id}/relationships/builds`, 'POST',
    { data: [{ type: 'builds', id: build.id }] })
  console.log(`${app.version} (${buildNumber}) is with ${group}`)
}

const step = { build, upload }[process.argv[2]]
if (!step) throw new Error('Choose build or upload')
await step()
