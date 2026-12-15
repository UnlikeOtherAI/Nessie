import assert from 'node:assert/strict'
import test from 'node:test'

import {
  browserDisclosureScope,
  liveSession,
  recordBrowserDisclosure,
} from '../src/run/browser-cloud/browser-tool-access.js'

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
  } as never)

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
    } } as never, {
      agentId: 'agent', actorContext: { tenant: { teamId: 'selected-team' } },
      consumedSources: { add: (scope: unknown) => scopes.push(scope) },
      run: { id: 'run', threadId: 'thread' },
    } as never)
    assert.equal(result.ok, true)
    return scopes
  }
  assert.deepEqual(await read('team', 'selected-team', null), [{ scopeType: 'team', scopeId: 'selected-team' }])
  assert.deepEqual(await read('team', 'other-team', null), [{ scopeType: 'agent', scopeId: 'agent' }])
  assert.deepEqual(await read('private', 'selected-team', null), [{ scopeType: 'agent', scopeId: 'agent' }])
  assert.deepEqual(await read('personal', 'selected-team', 'person'), [{ scopeType: 'user', scopeId: 'person' }])
  assert.deepEqual(browserDisclosureScope('agent', 'person', 'selected-team'), { scopeType: 'user', scopeId: 'person' })
})
