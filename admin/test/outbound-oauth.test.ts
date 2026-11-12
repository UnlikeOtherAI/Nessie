import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { activateTeamContent, retireTeamContent, scopedContentStorageKey } from '../src/lib/team-content-context.js'
import {
  browserConnectionCompletion, completePendingBrowserConnections, completeNativeConnectionCallback,
  hasPendingOutboundOAuth, outboundOAuthCallbackPath, withOutboundOAuthPost,
} from '../src/lib/outbound-oauth.js'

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
    assert.equal(f.records().browser.browser, true)
    assert.equal(f.records().browser.verifier, '')
    assert.equal(outboundOAuthCallbackPath('/api/comms/meta/connect'), '/api/comms/meta/callback')
    assert.equal(outboundOAuthCallbackPath('/api/comms/import-sources/mailchimp/connect'),
      '/api/comms/import-sources/mailchimp/callback')
    assert.equal(outboundOAuthCallbackPath('/api/unrelated/connect'), null)
  } finally { f.close() }
})


test('chat and all browser callback families resume from their stable state with no client-visible proof', async () => {
  const f = fixture()
  try {
    Reflect.deleteProperty(f.window, '__nessieDesktopPlatform')
    const paths = ['/api/agent-app-connection-requests/request/begin', '/api/agent-app-connection-requests/request/client',
      '/api/apps/calendar/connect', '/api/app-connections/account/reconnect', '/api/mcp/instances/account/oauth/start',
      '/api/comms/connections/google/start', '/api/comms/connections/microsoft/start', '/api/comms/connections/slack/start',
      '/api/comms/meta/connect', '/api/comms/import-sources/mailchimp/connect', '/api/comms/import-sources/linkedin/connect']
    for (const [index, path] of paths.entries()) {
      const post = (async () => ({
        authorizationUrl: 'https://provider.test/authorize?state=flow' + index,
      })) as ApiClient['post']
      await withOutboundOAuthPost(post)(path, {})
    }
    assert.equal(Object.keys(f.records()).length, paths.length)
    assert.equal(await completePendingBrowserConnections((async () => ({ pending: true })) as ApiClient['post']), false)
    activateTeamContent({ ...identity, userId: 'different-account' })
    await completePendingBrowserConnections((async () => { assert.fail('must not send another account’s state') }) as ApiClient['post'])
    activateTeamContent(identity)
    const requests: string[] = []
    assert.equal(await completePendingBrowserConnections((async (path, body) => {
      assert.deepEqual(Object.keys(body as object), ['state'])
      requests.push(path)
      return { completed: true }
    }) as ApiClient['post']), true)
    assert.equal(requests.length, paths.length)
    assert.deepEqual(f.records(), {})
  } finally { f.close() }
})


test('pending browser completion retains custody through renewal; a rejection cannot look like an old connected account', async () => {
  const f = fixture()
  try {
    Reflect.deleteProperty(f.window, '__nessieDesktopPlatform')
    await withOutboundOAuthPost((async () => ({ connectionId: 'existing',
      authorizationUrl: 'https://provider.test/authorize?state=retry' })) as ApiClient['post'])
      ('/api/app-connections/existing/reconnect', {})
    assert.equal(browserConnectionCompletion('existing'), 'pending')
    const records = f.records()
    await completePendingBrowserConnections((async () => ({ pending: true })) as ApiClient['post'])
    assert.deepEqual(f.records(), records)
    // A freshly created client after ordinary token renewal sends state only; it has no saved bearer to reuse.
    await completePendingBrowserConnections((async (_path, body) => {
      assert.deepEqual(body, { state: 'retry' })
      return { completed: false }
    }) as ApiClient['post'])
    assert.equal(browserConnectionCompletion('existing'), 'failed')
    await completePendingBrowserConnections((async () => { assert.fail('settled failures do not loop') }) as ApiClient['post'])
  } finally { f.close() }
})

test('concurrent browser tabs cannot let a losing claim replace the successful completion', async () => {
  for (const { winnerFirst, connectionId } of [
    { winnerFirst: false, connectionId: 'existing' }, { winnerFirst: true, connectionId: 'existing' },
    { winnerFirst: false, connectionId: undefined }, { winnerFirst: true, connectionId: undefined },
  ]) {
    const f = fixture()
    try {
      Reflect.deleteProperty(f.window, '__nessieDesktopPlatform')
      await withOutboundOAuthPost((async () => ({ connectionId,
        authorizationUrl: 'https://provider.test/authorize?state=concurrent' })) as ApiClient['post'])
        ('/api/app-connections/existing/reconnect', {})
      let finish!: (value: { completed: boolean }) => void
      let refuse!: (reason: unknown) => void
      const winner = completePendingBrowserConnections((() => new Promise(resolve => { finish = resolve })) as ApiClient['post'])
      const loser = completePendingBrowserConnections((() => new Promise((_resolve, reject) => { refuse = reject })) as ApiClient['post'])
      const rejectClaim = () => refuse(Object.assign(new Error('Claim lost'), { code: 'OAUTH_CLIENT_MISMATCH' }))
      if (winnerFirst) {
        finish({ completed: true })
        assert.equal(await winner, true)
        rejectClaim()
        await loser
      } else {
        rejectClaim()
        await loser
        if (connectionId) assert.equal(browserConnectionCompletion('existing'), 'failed')
        finish({ completed: true })
        assert.equal(await winner, true, 'successful mail/import completion still refreshes after a competing refusal')
      }
      assert.equal(browserConnectionCompletion('existing'), null)
      if (connectionId) assert.equal(f.records().concurrent.failed, false)
      else assert.deepEqual(f.records(), {})
    } finally { f.close() }
  }
})
