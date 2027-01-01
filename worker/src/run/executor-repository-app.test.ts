import assert from 'node:assert/strict'
import { publicEncrypt, randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { fjKeysPath, githubRequest, hostRequest, repositoryRefusal, type HostRequest } from '../repository-hooks/host.js'
import { openRepositorySession } from '../repository-hooks/session.js'

// Simulate other platforms without depending on the test host's path separator.
const keysPath = (...args: Parameters<typeof fjKeysPath>) => fjKeysPath(...args).replaceAll('\\', '/')

test('fj keys use platform data directories or the explicit file override', () => {
  assert.equal(keysPath('linux', '/home/u', {}), '/home/u/.local/share/forgejo-cli/keys.json')
  assert.equal(keysPath('linux', '/home/u', { XDG_DATA_HOME: '/data' }), '/data/forgejo-cli/keys.json')
  assert.equal(keysPath('win32', 'C:/Users/u', { APPDATA: 'C:/Roaming' }),
    'C:/Roaming/forgejo-cli/forgejo-cli/data/keys.json')
  assert.equal(keysPath('darwin', '/Users/u', {}), '/Users/u/Library/Application Support/forgejo-cli.forgejo-cli/keys.json')
  assert.equal(keysPath('linux', '/home/u', { FJ_KEYS_FILE: '/custom' }), '/custom')
})

// Keep the real spawn, pipes and exit handling. Only the child gets the preload.
async function ghFixture(t: TestContext, rejectInput: boolean) {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-gh-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  const script = join(dir, 'fixture.cjs')
  await writeFile(script, `
    const { closeSync, writeSync } = require('node:fs')
    // Windows keeps standard descriptors open. Exit with the large request unread there.
    if (${rejectInput} && process.platform !== 'win32') closeSync(0)
    writeSync(2, '(HT')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    writeSync(2, 'TP 403)')
    process.exit(1)
  `)
  if (process.platform === 'win32') await copyFile(process.execPath, join(dir, 'gh.exe'))
  else await symlink(process.execPath, join(dir, 'gh'))
  return githubRequest({ PATH: dir, NODE_OPTIONS: '--require=' + JSON.stringify(script.replaceAll('\\', '/')) })
}

test('missing gh and an HTTP status split across stderr writes yield distinct repair actions', async t => {
  const empty = await mkdtemp(join(tmpdir(), 'nessie-no-gh-'))
  t.after(() => rm(empty, { recursive: true, force: true }))
  assert.deepEqual(await githubRequest({ PATH: empty })('/user').catch(repositoryRefusal),
    { kind: 'refused', reason: 'missingCli' })
  const request = await ghFixture(t, false)
  assert.deepEqual(await request('/user').catch(repositoryRefusal), { kind: 'refused', reason: 'rights' })
})

test('case-insensitive repository approval, interleaved one-use keys, replay and expiry', async () => {
  const origin = 'https://api.example'
  const setup = { provider: 'github', host: 'github.com', repository: 'org/repo', pr: 1, ticketId: randomUUID() }
  const hooks: object[] = []
  const request: HostRequest = async (path, method, body) => {
    if (path === '/user') return { login: 'owner' }
    if (path === '/repos/org/repo') return { id: 3, full_name: 'Org/Repo' }
    if (path.includes('/hooks?')) return path.endsWith('page=2') ? [] : hooks
    if (path.endsWith('/pulls/1')) return { number: 1, base: { ref: 'main', repo: { id: 3 } },
      head: { sha: 'a'.repeat(40) } }
    if (method === 'POST' && body) {
      const data = body as { config: { url: string }; events: string[] }
      hooks.push({ name: 'web', id: hooks.length + 1, active: true, events: data.events,
        config: { url: data.config.url, content_type: 'json' } })
    }
    return []
  }
  let now = 0
  const call = openRepositorySession(origin, ['https://github.com/Org/Repo'], async () => request, () => now)
  const prepare = async () => {
    const attemptId = randomUUID()
    const identity = await call({ setup, attemptId })
    assert.ok(identity.kind === 'inspected')
    const triggerId = randomUUID()
    const sealed = publicEncrypt({ key: identity.publicKey, oaepHash: 'sha256',
      oaepLabel: Buffer.from(origin + '/api/triggers/' + triggerId + '/webhook') }, Buffer.from(randomUUID()))
    return { setup, attemptId, sender: { actor: 'owner', repositoryId: '3', triggerId, generation: attemptId, expiresAt: now + 120_000,
      plan: { target: attemptId, action: 'connect', interrupted: [] }, sealed: sealed.toString('base64') } }
  }
  const [first, second, expired] = await Promise.all([prepare(), prepare(), prepare()])
  assert.equal((await call({ ...first, attemptId: second.attemptId })).kind, 'refused')
  assert.equal((await call(first)).kind, 'installed')
  assert.equal((await call(first)).kind, 'refused')
  assert.equal((await call(second)).kind, 'installed')
  now += 60_000
  assert.equal((await call(expired)).kind, 'refused')
  assert.equal(hooks.length, 2)
})

const refusal = process.platform === 'win32' ? 'exiting with unread input' : 'closing stdin early'
test(`gh ${refusal} does not obscure the HTTP refusal`, async t => {
  const request = await ghFixture(t, true)
  assert.deepEqual(await request('/hooks', 'POST', { data: 'x'.repeat(2_000_000) })
    .catch(repositoryRefusal), { kind: 'refused', reason: 'rights' })
})

test('an expired Computer cannot create from a stale hook list after another Computer takes over', async () => {
  const origin = 'https://api.example'
  const setup = { provider: 'forgejo', host: 'forge.example', repository: 'org/repo', pr: 1, ticketId: randomUUID() }
  const triggerId = randomUUID()
  let now = 0
  const hooks: object[] = []
  let release!: () => void
  let notify!: () => void
  const paused = new Promise<void>(resolve => { notify = resolve })
  const resume = new Promise<void>(resolve => { release = resolve })
  const request = (slow: boolean): HostRequest => async (path, method, data) => {
    if (path === '/user') return { login: 'owner' }
    if (path === '/repos/org/repo') return { id: 3, full_name: 'org/repo' }
    if (path.endsWith('/pulls/1')) return { number: 1, base: { ref: 'main', repo: { id: 3 } },
      head: { sha: 'a'.repeat(40) } }
    if (path.includes('/hooks?')) {
      if (slow && path.includes('per_page=50')) { notify(); await resume; return [] }
      return path.endsWith('page=2') ? [] : hooks
    }
    if (method === 'POST' && data) {
      const { config, events } = data as { config: { url: string }; events: string[] }
      hooks.push({ type: 'forgejo', id: hooks.length + 1, active: true, events,
        config: { url: config.url, content_type: 'json' } })
    }
    return []
  }
  const target = randomUUID()
  const start = async (slow: boolean) => {
    const call = openRepositorySession(origin, ['https://forge.example/org/repo'], async () => request(slow), () => now)
    const attemptId = randomUUID()
    const identity = await call({ setup, attemptId })
    assert.ok(identity.kind === 'inspected')
    const sealed = publicEncrypt({ key: identity.publicKey, oaepHash: 'sha256',
      oaepLabel: Buffer.from(origin + '/api/triggers/' + triggerId + '/webhook') }, Buffer.from(randomUUID()))
    return call({ setup, attemptId, sender: { actor: 'owner', repositoryId: '3', triggerId, generation: attemptId, expiresAt: now + 120_000,
      plan: { target, action: 'connect', interrupted: [] }, sealed: sealed.toString('base64') } })
  }
  const first = start(true)
  await paused
  now += 60_000
  assert.equal((await start(false)).kind, 'installed')
  release()
  assert.equal((await first).kind, 'refused')
  assert.equal(hooks.length, 1)
})

test('only fj application tokens are accepted and OAuth credentials stay local', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-fj-'))
  const original = process.env.FJ_KEYS_FILE
  const file = join(dir, 'keys.json')
  process.env.FJ_KEYS_FILE = file
  t.after(async () => {
    if (original === undefined) delete process.env.FJ_KEYS_FILE
    else process.env.FJ_KEYS_FILE = original
    await rm(dir, { recursive: true, force: true })
  })
  const setup = { action: 'connect' as const, provider: 'forgejo' as const,
    host: 'forge.example', repository: 'org/repo', pr: 1, ticketId: randomUUID() }
  for (const type of ['OAuth', 'Application']) {
    await writeFile(file, JSON.stringify({ hosts: { [setup.host]: { type, token: randomUUID() } } }), { mode: 0o600 })
    const result = await hostRequest(setup).catch(repositoryRefusal)
    if (type === 'OAuth') assert.deepEqual(result, { kind: 'refused', reason: 'signIn' })
    else assert.equal(typeof result, 'function')
  }
})
