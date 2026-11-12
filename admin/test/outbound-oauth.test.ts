import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { activateTeamContent, retireTeamContent, scopedContentStorageKey } from '../src/lib/team-content-context.js'
import { completeNativeConnectionCallback, hasPendingOutboundOAuth,
  outboundOAuthCallbackPath, withOutboundOAuthPost } from '../src/lib/outbound-oauth.js'

const identity = { apiOrigin: 'https://api.example.test', organizationId: 'organization', teamId: 'team', userId: 'user' }
const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const fixture = () => {
  const values = new Map<string, string>()
  const events = new EventTarget()
  const window = Object.assign(events, { __nessieDesktopPlatform: 'windows' })
  const originals = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window, localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
  }
  activateTeamContent(identity)
  return { events, window, records: () => JSON.parse(values.get(scopedContentStorageKey('outbound-oauth')!) ?? '{}'),
    close: () => {
      retireTeamContent()
      for (const [name, original] of originals) {
        if (original) Object.defineProperty(globalThis, name, original)
        else Reflect.deleteProperty(globalThis, name)
      }
    } }
}
const returned = (state: string) => 'nessie://auth/callback?' + new URLSearchParams({ kind: 'connection', state,
  proof: 'p'.repeat(43) }).toString()
const start = (post: ApiClient['post']) => withOutboundOAuthPost(post)('/api/apps/github/connect', { scopeType: 'user' })

test('native origin keeps its verifier and completes with both proofs once, without a login exchange', async () => {
  const f = fixture()
  try {
    let challenge = ''
    await start((async (path, _body, headers) => {
      assert.equal(path, '/api/apps/github/connect')
      challenge = headers?.['X-Nessie-OAuth-Challenge'] ?? ''
      return { authorizationUrl: 'https://provider.test/authorize?state=first' }
    }) as ApiClient['post'])
    const verifier = f.records().first.verifier as string
    assert.equal(verifier.length, 43)
    assert.notEqual(verifier, challenge)
    assert.equal(digest(verifier), challenge)
    assert.equal(hasPendingOutboundOAuth('first'), true)
    let claims = 0
    let refreshes = 0
    f.events.addEventListener('nessie:connection-oauth-complete', () => { refreshes += 1 })
    const complete = (async (path, body, headers) => {
      claims += 1
      assert.equal(path, '/api/mcp/oauth/callback/complete')
      assert.deepEqual(body, { state: 'first', verifier, proof: 'p'.repeat(43) })
      assert.equal(headers, undefined)
      return { completed: true }
    }) as ApiClient['post']
    assert.equal(await completeNativeConnectionCallback(returned('first'), complete), true)
    assert.equal(await completeNativeConnectionCallback(returned('first'), complete), true)
    assert.equal(claims, 1)
    assert.equal(refreshes, 1)
    assert.equal(hasPendingOutboundOAuth('first'), false)
    assert.equal(f.records().first.verifier, '')
  } finally { f.close() }
})

test('a callback in a different team cannot use the original verifier or call the server', async () => {
  const f = fixture()
  try {
    await start((async () => ({ authorizationUrl: 'https://provider.test/authorize?state=first' })) as ApiClient['post'])
    activateTeamContent({ ...identity, teamId: 'other-team' })
    const complete = (async () => { assert.fail('wrong team must not send a proof') }) as ApiClient['post']
    await assert.rejects(completeNativeConnectionCallback(returned('first'), complete), /initiating connection/)
    activateTeamContent(identity)
    assert.equal(hasPendingOutboundOAuth('first'), true)
  } finally { f.close() }
})

test('completing a connection preserves another flow started while its claim was in flight', async () => {
  const f = fixture()
  try {
    await start((async () => ({ authorizationUrl: 'https://provider.test/authorize?state=first' })) as ApiClient['post'])
    let finish!: (result: { completed: boolean }) => void
    const completion = completeNativeConnectionCallback(returned('first'),
      (() => new Promise(resolve => { finish = resolve })) as ApiClient['post'])
    await start((async () => ({ authorizationUrl: 'https://provider.test/authorize?state=second' })) as ApiClient['post'])
    finish({ completed: true })
    await completion
    assert.equal(hasPendingOutboundOAuth('first'), false)
    assert.equal(hasPendingOutboundOAuth('second'), true)
  } finally { f.close() }
})

test('browser starts preserve the existing request and explicit doorway mapping', async () => {
  const f = fixture()
  try {
    Reflect.deleteProperty(f.window, '__nessieDesktopPlatform')
    const headers = { 'X-Request-Test': 'retained' }
    await withOutboundOAuthPost((async (_path, _body, received) => {
      assert.deepEqual(received, headers)
      return { authorizeUrl: 'https://provider.test/authorize?state=browser' }
    }) as ApiClient['post'])('/api/comms/connections/google/start', {}, headers)
    assert.deepEqual(f.records(), {})
    assert.equal(outboundOAuthCallbackPath('/api/comms/meta/connect'), '/api/comms/meta/callback')
    assert.equal(outboundOAuthCallbackPath('/api/comms/import-sources/mailchimp/connect'),
      '/api/comms/import-sources/mailchimp/callback')
    assert.equal(outboundOAuthCallbackPath('/api/unrelated/connect'), null)
  } finally { f.close() }
})
