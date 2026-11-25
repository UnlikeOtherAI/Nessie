import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { validateAppleProfile } from '../native/dictation/scripts/prepare-apple-profile.mjs'

const container = 'iCloud.com.unlikeotherai.dictation'
const request = { bundleIdentifier: 'com.unlikeotherai.nessie.desktop', teamIdentifier: '23B7GTLBN7', now: 1000 }
const profile = () => ({
  platform: 'OSX', teamIdentifier: request.teamIdentifier, entitlementTeam: request.teamIdentifier,
  applicationIdentifier: `${request.teamIdentifier}.${request.bundleIdentifier}`,
  getTaskAllow: 'false', expirationDate: '2099-01-01T00:00:00Z',
  cloudContainers: [container], ubiquityContainers: [container], services: ['CloudDocuments'], environments: ['Production'],
})

test('accepts an unexpired distribution profile for this app and shared history container', () => {
  assert.doesNotThrow(() => validateAppleProfile(profile(), request))
})

test('an Apple service wildcard permits CloudDocuments only with the named container and production environment', () => {
  const developerId = { ...profile(), services: ['*'], associatedDomains: ['*'] }
  const direct = { ...request, associatedDomains: ['applinks:app.nessie.works', 'applinks:*.nessie.works'] }
  assert.doesNotThrow(() => validateAppleProfile(developerId, direct))
  for (const field of ['cloudContainers', 'ubiquityContainers', 'environments']) {
    assert.throws(() => validateAppleProfile({ ...developerId, [field]: ['*'] }, direct))
  }
})

test('rejects another app, team, platform, development or expired profile', () => {
  for (const patch of [
    { platform: 'iOS' }, { teamIdentifier: 'OTHER' }, { entitlementTeam: 'OTHER' },
    { applicationIdentifier: '23B7GTLBN7.*' }, { getTaskAllow: 'true' },
    { expirationDate: '1970-01-01T00:00:00Z' }, { expirationDate: 'invalid' },
  ]) assert.throws(() => validateAppleProfile({ ...profile(), ...patch }, request))
})

test('rejects profiles without every requested production iCloud capability', () => {
  for (const field of ['cloudContainers', 'ubiquityContainers', 'services', 'environments']) {
    for (const value of [undefined, [], ['another-container'], ['Development']]) {
      assert.throws(() => validateAppleProfile({ ...profile(), [field]: value }, request))
    }
  }
})

test('Nessie app profiles must also authorize each associated domain', () => {
  const options = { ...request, associatedDomains: ['applinks:app.nessie.works', 'applinks:*.nessie.works'] }
  assert.throws(() => validateAppleProfile(profile(), options), /Associated Domains/)
  assert.throws(() => validateAppleProfile({ ...profile(), associatedDomains: ['applinks:app.nessie.works'] }, options),
    /Associated Domains/)
  assert.doesNotThrow(() => validateAppleProfile({ ...profile(), associatedDomains: ['*'] }, options))
})

test('all Mac distribution variants preflight and embed their own profile', async () => {
  for (const file of ['desktop/src-tauri/tauri.macos.conf.json', 'desktop/src-tauri/tauri.appstore.conf.json',
    'native/dictation-app/tauri.macos.conf.json']) {
    const config = JSON.parse(await readFile(new URL('../' + file, import.meta.url)))
    assert.match(config.build.beforeBundleCommand, /prepare-(apple|appstore)-profile\.mjs/u)
    assert.match(config.bundle.macOS.files['embedded.provisionprofile'], /embedded\.provisionprofile$/u)
  }
  const signer = await readFile(new URL('../desktop/scripts/build-signed-macos.mjs', import.meta.url), 'utf8')
  assert.ok(signer.includes("bundleEntitlements: join(root, 'desktop/src-tauri/Entitlements.plist')"))
  assert.ok(signer.indexOf("await prepareAppleProfile('desktop')") < signer.indexOf('await prepareMacExecutorRuntime'))
})
