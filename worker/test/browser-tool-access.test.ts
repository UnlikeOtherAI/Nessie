import assert from 'node:assert/strict'
import test from 'node:test'

import { BROWSER_OBSERVE_TOOL_ID, BROWSER_OPEN_TOOL_ID } from '@nessie/runtime'

import {
  liveSession,
  browserDisclosureScope,
  observeWithinGrantedOrigin,
  recordBrowserDisclosure,
  requireGrantedObservationOrigin,
} from '../src/run/browser-cloud/browser-tool-access.js'
import { cloudBrowserTool } from '../src/run/browser-cloud/browser-tools.js'

const unconfirmedTeamSession = {
  agentBrowser: { principalUserId: null, logins: [{ teamShareConfirmedAt: null }] },
  sessionKind: 'team',
  authenticated: true,
  browserbaseSessionId: 'browserbase-session',
  connectionId: 'connection',
  controlledByUserId: null,
  expiresAt: new Date(Date.now() + 60_000),
  id: 'session',
  status: 'active',
}

const accessFor = async (userId: string) =>
  liveSession({
    prisma: {
      cloudBrowserSession: { findMany: async () => [unconfirmedTeamSession] },
    },
  } as never, {
    agentId: 'agent',
    consumedSources: { add: () => undefined },
    run: { id: `run-${userId}`, threadId: 'thread' },
  } as never, BROWSER_OBSERVE_TOOL_ID)

test('a team login nobody confirmed for the team refuses browser reads for both Alice and Bob', async () => {
  const [alice, bob] = await Promise.all([accessFor('alice'), accessFor('bob')])
  assert.equal(alice.ok, false)
  assert.equal(bob.ok, false)
  if (!alice.ok && !bob.ok) {
    assert.match(alice.result.output, /nobody confirmed for the whole team/)
    assert.equal(alice.result.output, bob.result.output)
  }
})

test('a signed-in browser cannot omit the run disclosure sink', () => {
  assert.throws(
    () => recordBrowserDisclosure({ agentId: 'agent' } as never, 'person'),
    /requires the run disclosure source sink/,
  )
})

test('only an authorized confirmed browser in the selected team records a shared team basis', async () => {
  const read = async (kind: 'team' | 'private' | 'personal', teamId: string, principalUserId: string | null) => {
    const scopes: unknown[] = []
    const session = {
      ...unconfirmedTeamSession, teamId, sessionKind: kind,
      agentBrowser: kind === 'private' ? null : {
        kind, teamId, principalUserId, logins: [{ teamShareConfirmedAt: new Date() }],
      },
    }
    const result = await liveSession({ prisma: {
      cloudBrowserSession: { findMany: async () => [session] },
      browserPersonalAccessGrant: { findFirst: async () => null },
    } } as never, {
      agentId: 'agent', actorContext: { tenant: { teamId: 'selected-team' } },
      consumedSources: { add: (scope: unknown) => scopes.push(scope) },
      run: { id: 'run', threadId: 'thread' },
    } as never, BROWSER_OBSERVE_TOOL_ID)
    assert.equal(result.ok, true)
    return scopes
  }
  assert.deepEqual(await read('team', 'selected-team', null), [{ scopeType: 'team', scopeId: 'selected-team' }])
  assert.deepEqual(await read('team', 'other-team', null), [{ scopeType: 'agent', scopeId: 'agent' }])
  assert.deepEqual(await read('private', 'selected-team', null), [{ scopeType: 'agent', scopeId: 'agent' }])
  assert.deepEqual(await read('personal', 'selected-team', 'person'), [{ scopeType: 'user', scopeId: 'person' }])
  assert.deepEqual(browserDisclosureScope('agent', 'person', 'selected-team'), { scopeType: 'user', scopeId: 'person' })
})

test('a deferred observation redirected outside a temporary grant emits no output', async () => {
  const cdp = {
    call: async () => ({
      currentIndex: 0,
      entries: [{ url: 'https://signin.example.test/complete' }],
    }),
  }
  let rendered = false
  await assert.rejects(async () => {
    const observation = await observeWithinGrantedOrigin(
      cdp as never,
      ['https://signin.example.test'],
      async () => ({ url: 'https://outside.example.test/redirected-while-capturing' }),
    )
    rendered = observation.url.length > 0
  }, /approved sites/)
  assert.equal(rendered, false)
})

test('the post-observation page check catches a redirect after the snapshot', async () => {
  const cdp = {
    call: async () => ({
      currentIndex: 0,
      entries: [{ url: 'https://outside.example.test/after-capture' }],
    }),
  }
  await assert.rejects(
    () => requireGrantedObservationOrigin(
      cdp as never,
      ['https://signin.example.test'],
      'https://signin.example.test/snapshot',
    ),
    /approved sites/,
  )
})

test('browser_open keeps an adopted temporary session instead of requesting another login', async () => {
  const result = await cloudBrowserTool(BROWSER_OPEN_TOOL_ID, {
    url: 'https://signin.example.test',
  }, {
    agentId: 'agent',
    channel: { organizationId: 'organization' },
    cloudBrowser: {
      prisma: {
        browserPersonalAccessGrant: {
          findFirst: async () => ({
            expiresAt: new Date(Date.now() + 60_000),
            id: 'grant',
            origins: ['https://signin.example.test'],
          }),
        },
      },
    },
    run: { id: 'successor', threadId: 'thread' },
  } as never)

  assert.deepEqual(result, {
    inputSummary: '{"url":"https://signin.example.test"}',
    output: 'A private browser session is already active for this task. Do not request another sign-in. '
      + 'Use browser_observe, then browser_act within its approved origins to continue.',
    success: true,
  })
})
