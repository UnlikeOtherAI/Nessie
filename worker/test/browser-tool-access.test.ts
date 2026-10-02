import assert from 'node:assert/strict'
import test from 'node:test'

import {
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
