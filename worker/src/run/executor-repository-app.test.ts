import assert from 'node:assert/strict'
import { publicEncrypt, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fjKeysPath, githubRequest, repositoryRefusal, type HostRequest } from '../repository-hooks/host.js'
import { openRepositorySession } from '../repository-hooks/session.js'

test('fj keys use platform data directories or the explicit file override', () => {
  assert.equal(fjKeysPath('linux', '/home/u', {}), '/home/u/.local/share/forgejo-cli/keys.json')
  assert.equal(fjKeysPath('linux', '/home/u', { XDG_DATA_HOME: '/data' }), '/data/forgejo-cli/keys.json')
  assert.equal(fjKeysPath('win32', 'C:/Users/u', { APPDATA: 'C:/Roaming' }).replaceAll('\\', '/'),
    'C:/Roaming/forgejo-cli/forgejo-cli/data/keys.json')
  assert.equal(fjKeysPath('darwin', '/Users/u', {}), '/Users/u/Library/Application Support/forgejo-cli.forgejo-cli/keys.json')
  assert.equal(fjKeysPath('linux', '/home/u', { FJ_KEYS_FILE: '/custom' }), '/custom')
})

test('missing gh and an HTTP status split across stderr writes yield distinct repair actions', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-gh-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const request = githubRequest({ PATH: dir })
  assert.deepEqual(await request('/user').catch(repositoryRefusal), { kind: 'refused', reason: 'missingCli' })
  await writeFile(join(dir, 'gh'), '#!/bin/sh\nprintf "(HT" >&2\n/bin/sleep 0.05\nprintf "TP 403)" >&2\nexit 1\n',
    { mode: 0o700 })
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
    return { setup, attemptId, sender: { actor: 'owner', repositoryId: '3', triggerId, generation: attemptId,
      plan: { target: attemptId, action: 'connect', interrupted: [] }, sealed: sealed.toString('base64') } }
  }
  const [first, second, expired] = await Promise.all([prepare(), prepare(), prepare()])
  assert.equal((await call({ ...first, attemptId: second.attemptId })).kind, 'refused')
  assert.equal((await call(first)).kind, 'installed')
  assert.equal((await call(first)).kind, 'refused')
  assert.equal((await call(second)).kind, 'installed')
  now += 121_000
  assert.equal((await call(expired)).kind, 'refused')
  assert.equal(hooks.length, 2)
})
