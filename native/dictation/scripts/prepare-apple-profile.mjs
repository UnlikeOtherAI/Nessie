import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const executeFile = promisify(execFile)
const container = 'iCloud.com.unlikeotherai.dictation'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const targets = {
  desktop: ['com.unlikeotherai.nessie.desktop', 'NESSIE_DESKTOP_ICLOUD_PROFILE', 'desktop/src-tauri/apple'],
  standalone: ['com.unlikeotherai.dictation.desktop', 'NESSIE_DICTATION_ICLOUD_PROFILE', 'native/dictation-app/apple'],
  appstore: ['com.unlikeotherai.nessie', 'NESSIE_DESKTOP_APPSTORE_PROFILE', 'desktop/src-tauri/appstore'],
}
const nessieAssociatedDomains = ['applinks:app.nessie.works', 'applinks:*.nessie.works']

export function validateAppleProfile(metadata, { bundleIdentifier, teamIdentifier, associatedDomains = [], now = Date.now() }) {
  if (metadata.platform !== 'OSX') throw new Error('The provisioning profile must authorize macOS.')
  if (metadata.teamIdentifier !== teamIdentifier || metadata.entitlementTeam !== teamIdentifier) {
    throw new Error('The provisioning profile belongs to a different Apple Developer team.')
  }
  if (metadata.applicationIdentifier !== `${teamIdentifier}.${bundleIdentifier}`) {
    throw new Error(`The provisioning profile does not authorize ${bundleIdentifier}.`)
  }
  if (metadata.getTaskAllow !== 'false') throw new Error('A distribution provisioning profile is required.')
  const expires = Date.parse(metadata.expirationDate)
  if (!Number.isFinite(expires) || expires <= now) throw new Error('The provisioning profile has expired.')
  for (const [field, value] of [
    ['cloudContainers', container], ['ubiquityContainers', container],
    ['services', 'CloudDocuments'], ['environments', 'Production'],
  ]) {
    if (!metadata[field]?.includes(value)) {
      throw new Error(`The provisioning profile does not authorize ${field}: ${value}.`)
    }
  }
  for (const domain of associatedDomains) {
    if (!metadata.associatedDomains?.some(allowed => allowed === '*' || allowed === domain)) {
      throw new Error(`The provisioning profile does not authorize Associated Domains for ${domain}.`)
    }
  }
}

async function decodeProfile(source) {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-apple-profile-'))
  const path = join(directory, 'profile.plist')
  try {
    const { stdout } = await executeFile('/usr/bin/security', ['cms', '-D', '-i', source], { maxBuffer: 4 * 1024 * 1024 })
    await writeFile(path, stdout, { mode: 0o600 })
    const value = async key => (await executeFile('/usr/libexec/PlistBuddy', ['-c', `Print ${key}`, path])).stdout.trim()
    const list = async key => {
      const values = []
      for (let index = 0; index < 100; index++) {
        const item = await value(`${key}:${index}`).catch(() => null)
        if (item === null) break
        values.push(item)
      }
      return values
    }
    const entitlement = ':Entitlements:'
    const environments = await list(entitlement + 'com.apple.developer.icloud-container-environment')
    if (!environments.length) {
      environments.push(await value(entitlement + 'com.apple.developer.icloud-container-environment').catch(() => ''))
    }
    return {
      platform: await value(':Platform:0'),
      teamIdentifier: await value(':TeamIdentifier:0'),
      entitlementTeam: await value(entitlement + 'com.apple.developer.team-identifier'),
      applicationIdentifier: await value(entitlement + 'com.apple.application-identifier')
        .catch(() => value(entitlement + 'application-identifier')),
      getTaskAllow: await value(entitlement + 'com.apple.security.get-task-allow')
        .catch(() => value(entitlement + 'get-task-allow')).catch(() => 'false'),
      expirationDate: await value(':ExpirationDate'),
      cloudContainers: await list(entitlement + 'com.apple.developer.icloud-container-identifiers'),
      ubiquityContainers: await list(entitlement + 'com.apple.developer.ubiquity-container-identifiers'),
      services: await list(entitlement + 'com.apple.developer.icloud-services'),
      environments,
      associatedDomains: await list(entitlement + 'com.apple.developer.associated-domains'),
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function prepareAppleProfile(target) {
  if (process.platform !== 'darwin') throw new Error('Apple bundles must be prepared on macOS.')
  const configuration = targets[target]
  if (!configuration) throw new Error('Choose desktop, standalone or appstore.')
  const [bundleIdentifier, variable, directory] = configuration
  const source = process.env[variable]
  if (!source) throw new Error(`Set ${variable} to the distribution profile authorizing ${bundleIdentifier} and ${container}.`)
  const teamIdentifier = process.env.NESSIE_DESKTOP_SIGNING_TEAM_ID
  if (teamIdentifier !== '23B7GTLBN7') throw new Error('NESSIE_DESKTOP_SIGNING_TEAM_ID must match the configured UnlikeOtherAI Apple team.')
  const identity = process.env.APPLE_SIGNING_IDENTITY ?? ''
  const identityPrefix = target === 'appstore' ? /^(Apple Distribution|3rd Party Mac Developer Application): /u : /^Developer ID Application: /u
  if (!identityPrefix.test(identity) || !identity.endsWith(`(${teamIdentifier})`)) {
    throw new Error('APPLE_SIGNING_IDENTITY must name the matching team distribution certificate for this bundle.')
  }
  const destination = resolve(root, directory, 'embedded.provisionprofile')
  const profile = resolve(source)
  if (profile === destination) throw new Error('Keep the source provisioning profile outside the generated bundle files.')
  // Remove stale output before validation: a failed preflight must not leave an old profile usable.
  await rm(destination, { force: true })
  const metadata = await decodeProfile(profile)
  validateAppleProfile(metadata, {
    bundleIdentifier, teamIdentifier, associatedDomains: target === 'standalone' ? [] : nessieAssociatedDomains,
  })
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(profile, destination)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareAppleProfile(process.argv[2])
}
