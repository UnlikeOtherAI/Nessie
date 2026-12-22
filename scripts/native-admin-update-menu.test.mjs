import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../admin/src/lib/native-admin-cache.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source.replace('import.meta.env.PROD', 'true'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const current = 'a'.repeat(64)
const candidate = { schema: 1, version: 'b'.repeat(64), manifestSha256: 'c'.repeat(64), releaseVersion: '1.0.1' }

const fixture = ({ dismissed = null, nativeReleaseNotes } = {}) => {
  const state = { dismissed, latest: candidate, offline: false, reloads: 0, failDismiss: false, failAccept: false }
  const commands = []
  const worker = { state: 'activated', postMessage(message, [port]) {
    commands.push(message)
    if (message.action === 'dismiss' && !state.failDismiss) state.dismissed = message.version
    const failed = message.action === 'dismiss' && state.failDismiss
    queueMicrotask(() => port.reply({ data: {
      ok: !failed, protocol: 1, active: current, selected: current, dismissed: state.dismissed,
      generation: 1, maxOperationMs: 1000, pinnedVersion: current, cacheable: true,
      ...(message.action === 'accept' ? { operation: { status: state.failAccept ? 'failed' : 'committed' } } : {}),
    } }))
  } }
  const registration = { active: worker, updateViaCache: 'all' }
  const exports = {}
  const sandbox = {
    exports, crypto: { randomUUID: () => 'test-operation' }, AbortSignal, Date,
    require: (id) => id === './tenant-navigation' ? { isNativeShell: () => true }
      : id === './native-shell' ? { readNativeShellInfo: () => ({ nativeReleaseNotes }) }
      : { registerServiceWorker: async () => registration },
    window: { setTimeout: () => 1, clearTimeout() {}, setInterval() {}, addEventListener() {},
      location: { reload() { state.reloads++ } } },
    document: { querySelector: () => ({ content: current }), addEventListener() {} },
    navigator: { serviceWorker: { controller: worker, getRegistration: async () => registration, addEventListener() {} } },
    MessageChannel: class {
      port1 = { close() {}, onmessage: null }
      port2 = { reply: (event) => this.port1.onmessage(event) }
    },
    fetch: async (url) => {
      if (state.offline) throw new Error('offline')
      return new Response(JSON.stringify(url.includes('/releases/')
        ? { version: current, releaseVersion: '1.0.0' } : state.latest))
    },
  }
  vm.runInNewContext(compiled, sandbox)
  return { api: exports, state, commands, async start() {
    exports.installNativeAdminCache()
    await exports.checkNativeAdminUpdate()
  } }
}

test('dismissal retains the available update and the menu reopens it offline', async () => {
  const f = fixture()
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease, undefined)
  await f.start()
  assert.equal(f.api.nativeAdminUpdateSnapshot().release.version, candidate.version)
  await f.api.dismissNativeAdminUpdate()
  assert.equal(f.api.nativeAdminUpdateSnapshot().release, null)
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease.version, candidate.version)
  f.state.offline = true
  f.api.showNativeAdminUpdate()
  assert.equal(f.api.nativeAdminUpdateSnapshot().release.version, candidate.version)
  assert.equal(f.state.reloads, 0)
  assert.equal(f.commands.filter(({ action }) => action === 'accept').length, 0)
})

test('Not now closes the prompt also when the worker cannot remember it', async () => {
  const f = fixture()
  await f.start()
  f.state.failDismiss = true
  await f.api.dismissNativeAdminUpdate()
  assert.equal(f.api.nativeAdminUpdateSnapshot().release, null)
  assert.equal(f.api.nativeAdminUpdateSnapshot().failed, false)
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease.version, candidate.version)
  await f.api.checkNativeAdminUpdate(false, true)
  assert.equal(f.api.nativeAdminUpdateSnapshot().release, null, 'the answer holds for as long as the page is open')
})

test('restart discovers a dismissed candidate without reopening the dialog', async () => {
  const f = fixture({ dismissed: candidate.version })
  await f.start()
  assert.equal(f.api.nativeAdminUpdateSnapshot().release, null)
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease.version, candidate.version)
  f.api.showNativeAdminUpdate()
  await f.api.acceptNativeAdminUpdate()
  assert.equal(f.state.reloads, 1)
})

test('current release clears the action and failed discovery never invents an update', async () => {
  const f = fixture()
  f.state.latest = { ...candidate, version: current }
  await f.start()
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease, null)
  f.api.showNativeAdminUpdate()
  assert.equal(f.api.nativeAdminUpdateSnapshot().release, null)
  const offline = fixture()
  offline.state.offline = true
  await offline.start()
  assert.equal(offline.api.nativeAdminUpdateSnapshot().availableRelease, undefined)
})

test('failed installation keeps the candidate available for retry', async () => {
  const f = fixture({ dismissed: candidate.version })
  await f.start()
  f.api.showNativeAdminUpdate()
  f.state.failAccept = true
  await f.api.acceptNativeAdminUpdate()
  assert.equal(f.api.nativeAdminUpdateSnapshot().failed, true)
  await f.api.checkNativeAdminUpdate(true, false, true)
  assert.equal(f.api.nativeAdminUpdateSnapshot().failed, true, 'API recovery must not erase the retry error')
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease.version, candidate.version)
  assert.equal(f.state.reloads, 0)
  f.state.failAccept = false
  await f.api.acceptNativeAdminUpdate()
  assert.equal(f.state.reloads, 1)
})

test('builds with native release notes never offer a hosted bundle on launch, refresh or failed reads', async () => {
  const f = fixture({ nativeReleaseNotes: 1 })
  await f.start()
  f.api.checkNativeAdminUpdateAfterApiFailure()
  assert.equal(f.api.requestNativeAdminRefresh(), false)
  await f.api.checkNativeAdminUpdate(true)
  assert.equal(f.api.nativeAdminUpdateSnapshot().release, null)
  assert.equal(f.api.nativeAdminUpdateSnapshot().availableRelease, undefined)
  assert(!f.commands.some((command) => command.action === 'accept'))
})
