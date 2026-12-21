import assert from 'node:assert/strict'
import test from 'node:test'
import { PERSON_MESSAGE_AUTHORSHIP, type KelpieAccountDevice } from '@nessie/schemas'
import { kelpieBrowserFromMessage, kelpieSendingBrowser } from '@nessie/runtime/kelpie'
import { chooseBrowser, personalBrowserComputer, requireResearchTab,
  selectedKelpieDevice, exactKelpieSelection } from '../src/run/kelpie-selection.js'
import { kelpieResultForModel } from '../src/run/kelpie-result.js'
import { requireKelpieCapability, summarizeKelpieInput } from '../src/run/kelpie-tools.js'

test('a run without a triggering message cannot inherit a browser from the conversation', async () => {
  const db = { message: { findFirst: () => assert.fail('No message was supplied') } }
  for (const messageId of [undefined, null]) {
    assert.equal(await kelpieSendingBrowser(db as never, { messageId, threadId: 'thread' }, 'person'), null)
  }
})

const device = '0cc01d2f-cd03-45e7-96d4-e6aba57b5f79'
test('typed page values never enter a durable tool input summary', () => {
  for (const text of ['hunter2', '739215', 'soukromá poznámka']) {
    const summary = summarizeKelpieInput({ request: { version: 1, method: 'tab.type', tabId: 'tab-1', params: { text } } })
    assert.ok(!summary.includes(text))
    assert.ok(summary.includes('[withheld]'))
  }
})

test('a composer selection stays exact even when the model proposes a different ready browser', () => {
  assert.equal(exactKelpieSelection(device, undefined), device)
  assert.equal(exactKelpieSelection(device, device), device)
  assert.throws(() => exactKelpieSelection(device, 'another-device'), /different Kelpie/)
  assert.equal(exactKelpieSelection(undefined, device), device)
})

test('an old protocol capability is never treated as browser-control v1', () => {
  const old = { capabilities: ['browser.control', 'page.extract'] }
  assert.throws(() => requireKelpieCapability(old, 'browser.control.v1'), /needs an update/u)
  assert.equal(requireKelpieCapability(old, 'page.extract'), old)
})

test('selection is loaded only from the triggering requester’s live person-authored message', async () => {
  let metadata: unknown = { authorship: PERSON_MESSAGE_AUTHORSHIP, kelpieDeviceId: device }
  const context = { run: { messageId: 'trigger', threadId: 'thread' }, prisma: {
    message: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: 'trigger', threadId: 'thread', userId: 'person',
        role: 'user', deletedAt: null }, select: { metadata: true } })
      return { metadata }
    } },
  } }
  assert.equal(await selectedKelpieDevice(context as never, 'person'), device)
  metadata = { kelpieDeviceId: device }
  assert.equal(await selectedKelpieDevice(context as never, 'person'), undefined)
  metadata = { authorship: PERSON_MESSAGE_AUTHORSHIP, kelpieDeviceId: 'malformed' }
  await assert.rejects(selectedKelpieDevice(context as never, 'person'), /invalid/)
})

test('native snapshot pixels never become base64 prose in model context', () => {
  for (const image of [{ screenshot: { data: 'encoded-pixels' } }, { image: 'encoded-pixels' }]) {
    const result = kelpieResultForModel({ operation: 'snapshot', output: {
      ...image, page: { elements: [{ selector: '#booking', label: 'Reserve' }] },
    } } as never)
    assert.ok(!JSON.stringify(result).includes('encoded-pixels'))
    assert.deepEqual(result.output?.page, { elements: [{ selector: '#booking', label: 'Reserve' }] })
  }
})

const desktop = (id: string, status: KelpieAccountDevice['status'] = 'ready'): KelpieAccountDevice => ({
  id, installationId: id, label: 'Home', platform: 'macos', capabilities: ['browser.control.v1', 'browser.present.v1'],
  status, modelReady: false, modelInstalled: false, modelCapabilities: [], delegatedBrowsing: false,
  lastSeenAt: new Date().toISOString(),
})

test('a native send uses the embedded sending desktop even with uppercase Mac UUIDs and another ready device', () => {
  const sender = kelpieBrowserFromMessage({ authorship: PERSON_MESSAGE_AUTHORSHIP, nativeBrowserClientId: device,
    nativeBrowserInstallationId: device.toUpperCase() })
  const local = desktop(device, 'standby')
  assert.deepEqual(chooseBrowser([desktop('other'), local], sender), { kind: 'device', device: local })
  assert.deepEqual(chooseBrowser([], sender), { kind: 'native' })
  assert.deepEqual(chooseBrowser([local], {}), { kind: 'native' })
})

test('web prefers a ready embedded desktop, then standby, and skips standalone, phones and inactive devices', () => {
  const home = { ...desktop('home', 'standby'), platform: 'windows' }
  const skipped: KelpieAccountDevice[] = [{ ...desktop(device), capabilities: ['browser.control.v1'] },
    { ...desktop('phone'), platform: 'ios' }, desktop('offline', 'offline'), desktop('paused', 'paused'),
    desktop('revoked', 'revoked'), desktop('signed_out', 'signed_out')]
  assert.deepEqual(chooseBrowser(skipped, null), { kind: 'cloud' })
  assert.deepEqual(chooseBrowser([...skipped, home], null), { kind: 'device', device: home })
  const ready = desktop('a')
  for (const alternatives of [[ready, desktop('b')], [desktop('b'), ready]]) {
    assert.deepEqual(chooseBrowser([home, ...alternatives], null), { kind: 'device', device: ready })
  }
  assert.deepEqual(chooseBrowser([home, ...skipped], { installationId: 'paused' }), { kind: 'device', device: home })
})

test('choices and continuations never fail over silently and a secondary read cannot replace the primary', () => {
  const primary = desktop('primary')
  const other = desktop('other')
  const devices = [primary, other]
  assert.deepEqual(chooseBrowser(devices, null, 'missing'), { kind: 'unavailable' })
  assert.deepEqual(chooseBrowser(devices, null, undefined, 'missing'), { kind: 'unavailable' })
  assert.throws(() => chooseBrowser(devices, null, undefined, primary.id, other.id), /already has/)
  assert.throws(() => chooseBrowser(devices, null, primary.id, primary.id, other.id, true), /different/)
  assert.throws(() => chooseBrowser(devices, null, undefined, undefined, other.id, true), /second desktop/)
  assert.deepEqual(chooseBrowser(devices, null, undefined, primary.id, other.id, true), { kind: 'device', device: other })
  assert.deepEqual(chooseBrowser(devices, null, undefined, primary.id), { kind: 'device', device: primary })
})

test('only a bound, private, live Nessie Computer with an available browser is a fallback', async () => {
  const app = { server: 'kelpie', available: false, observedAt: new Date().toISOString() }
  const context = { channel: { organizationId: 'org' }, devCodingToolset: { kelpieComputerIds: [] as string[], machines: [] },
    prisma: { executor: { findMany: async ({ where }: { where: Record<string, unknown> }) => {
      assert.deepEqual(where.id, { in: ['bound'] })
      assert.equal(where.scopeKind, 'private')
      assert.equal(where.pairingOwnerUserId, 'person')
      assert.equal(where.organizationId, 'org')
      assert.equal(where.status, 'online')
      assert.equal(where.ownerPausedAt, null)
      assert.ok(where.localMcpObservedAt && where.lastSeenAt)
      return [{ id: 'bound', localMcp: [app] }]
    } } } }
  const lookup = () => personalBrowserComputer(context as never, 'person')
  assert.equal(await lookup(), undefined)
  context.devCodingToolset.kelpieComputerIds.push('bound')
  assert.equal(await lookup(), undefined)
  app.available = true
  app.observedAt = new Date(0).toISOString()
  assert.equal(await lookup(), undefined)
  app.observedAt = new Date().toISOString()
  assert.deepEqual(await lookup(), { kind: 'computer', executorId: 'bound' })
})

test('a second desktop cannot read an arbitrary tab without its creation job', async () => {
  await assert.rejects(requireResearchTab({ atRestEncryptionKeyRing: {} } as never, {} as never, device,
    { tabId: 'other', tabVersion: 'current' }), /researchJobId/)
})
