import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { SlackFetchLike } from '@nessie/comms-providers'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runSlackMessagePostTool, SLACK_POST_SCOPE } from './slack-post.js'

/**
 * Posting to Slack as the person, against a stand-in for Slack's Web API:
 * the request Slack would receive, the scope check that fails closed before
 * anything is sent, and the refusals that ask the person to reconnect. No
 * Slack workspace was called.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '33333333-3333-4333-8333-333333333333'
const JANA = '22222222-2222-4222-8222-222222222222'
const READ_SCOPES = ['channels:history', 'channels:read', 'users:read', 'search:read']

type Connection = { id: string; status: string; grantedScopes: string[]; ownerUserId: string; teamId: string }
type Fixture = { connection: Connection; resourceIds: string[] }

const setup = (connection: Partial<Connection> = {}) => {
  const fixture: Fixture = {
    connection: { id: 'conn-jana', status: 'active', grantedScopes: [...READ_SCOPES, SLACK_POST_SCOPE],
      ownerUserId: JANA, teamId: TEAM, ...connection },
    resourceIds: ['C0LAUNCH'],
  }
  const marked: string[] = []
  const prisma = {
    commsResource: {
      findFirst: async ({ where }: { where: { externalId: string; connection: Record<string, unknown> } }) => {
        const { connection: wanted } = where
        const { connection } = fixture
        const owned = connection.ownerUserId === wanted.ownerUserId && connection.teamId === wanted.teamId
          && wanted.organizationId === ORG && wanted.provider === 'slack' && connection.status !== 'disconnected'
        return owned && fixture.resourceIds.includes(where.externalId)
          ? { connection: { id: fixture.connection.id, status: fixture.connection.status,
            grantedScopes: fixture.connection.grantedScopes } }
          : null
      },
    },
    commsConnection: {
      updateMany: async ({ where }: { where: { id: string } }) => { marked.push(where.id); return { count: 1 } },
    },
    // The owner's health alert (recordCommsConnectionHealth): this fake claims no change.
    $queryRaw: async () => [],
  }
  const context = {
    actorContext: {
      actionContext: { effectiveUserId: JANA },
      actor: { actorId: JANA, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORG, teamId: TEAM },
    },
    agentId: 'agent-1', agentKind: 'personal_assistant',
    channel: { id: 'home-dm', organizationId: ORG, owningTeamId: TEAM },
    prisma,
  } as unknown as BuiltinToolRuntimeContext
  const sent: Array<{ url: string; authorization: string | null; body: URLSearchParams }> = []
  let answer: () => Response = () => Response.json({ ok: true, channel: 'C0LAUNCH', ts: '1763380000.000200' })
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    sent.push({ url: String(input), authorization: headers.get('authorization'),
      body: new URLSearchParams(String(init?.body ?? '')) })
    return answer()
  }) as SlackFetchLike
  const loaded: string[] = []
  const deps = {
    postingEnabled: true,
    fetchImpl,
    loadCredential: async (connectionId: string) => {
      loaded.push(connectionId)
      return { credential: { accessToken: 'xoxp-synthetic-user-token' } }
    },
  }
  return {
    context, deps, sent, loaded, marked, fixture,
    answer: (next: () => Response) => { answer = next },
  }
}

test('a post goes to chat.postMessage as the person, in the thread when one is named', async () => {
  const harness = setup()
  const result = await runSlackMessagePostTool(harness.context,
    { conversationId: 'C0LAUNCH', text: 'Spuštění je v pondělí.', threadId: '1763379000.000100' }, harness.deps)
  assert.equal(harness.sent.length, 1)
  assert.equal(harness.sent[0]?.url, 'https://slack.com/api/chat.postMessage')
  assert.equal(harness.sent[0]?.authorization, 'Bearer xoxp-synthetic-user-token')
  assert.deepEqual(Object.fromEntries(harness.sent[0]!.body),
    { channel: 'C0LAUNCH', text: 'Spuštění je v pondělí.', thread_ts: '1763379000.000100' })
  assert.deepEqual(JSON.parse(result.outputPreview),
    { posted: true, conversationId: 'C0LAUNCH', messageId: '1763380000.000200', threadId: '1763379000.000100' })
})

test('a connection granted without chat:write is refused before Slack is called or the token opened', async () => {
  const harness = setup({ grantedScopes: READ_SCOPES })
  await assert.rejects(runSlackMessagePostTool(harness.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' },
    harness.deps), /does not allow posting yet\. Reconnect Slack/)
  assert.deepEqual([harness.sent.length, harness.loaded.length], [0, 0])
})

test('a conversation outside the person\'s own connection, or one to sign in again, posts nothing', async () => {
  const other = setup()
  await assert.rejects(runSlackMessagePostTool(other.context, { conversationId: 'C0ELSEWHERE', text: 'Ahoj' },
    other.deps), /not one of your connected Slack conversations/)
  const expired = setup({ status: 'needs_reauthorization' })
  await assert.rejects(runSlackMessagePostTool(expired.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' },
    expired.deps), /sign in again\. Reconnect Slack/)
  assert.deepEqual([other.sent.length, expired.sent.length], [0, 0])
})

test('Slack\'s refusals: a revoked token marks the connection, a missing scope asks to reconnect', async () => {
  const revoked = setup()
  revoked.answer(() => Response.json({ ok: false, error: 'token_revoked' }))
  await assert.rejects(runSlackMessagePostTool(revoked.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' },
    revoked.deps), /no longer accepts this connection/)
  assert.deepEqual(revoked.marked, ['conn-jana'])
  const scope = setup()
  scope.answer(() => Response.json({ ok: false, error: 'missing_scope' }))
  await assert.rejects(runSlackMessagePostTool(scope.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' }, scope.deps),
    /does not allow posting yet/)
  const notMember = setup()
  notMember.answer(() => Response.json({ ok: false, error: 'not_in_channel' }))
  await assert.rejects(runSlackMessagePostTool(notMember.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' },
    notMember.deps), /not a member of that conversation/)
})

test('an unclear answer is never retried, because the message may already be posted', async () => {
  const harness = setup()
  harness.answer(() => new Response('upstream', { status: 503 }))
  await assert.rejects(runSlackMessagePostTool(harness.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' },
    harness.deps), /did not confirm the post/)
  assert.equal(harness.sent.length, 1)
})

test('arguments outside the declared shape are refused', async () => {
  const harness = setup()
  for (const args of [
    { conversationId: 'C0LAUNCH' },
    { conversationId: 'c0launch', text: 'x' },
    { conversationId: 'C0LAUNCH', text: 'x'.repeat(4001) },
    { conversationId: 'C0LAUNCH', text: 'x', threadId: 'yesterday' },
    { conversationId: 'C0LAUNCH', text: 'x', as_user: true },
  ]) await assert.rejects(runSlackMessagePostTool(harness.context, args, harness.deps))
  assert.equal(harness.sent.length, 0)
})

test('with posting off, a call that reaches the tool is refused before anything is read or sent', async () => {
  const harness = setup()
  await assert.rejects(runSlackMessagePostTool(harness.context, { conversationId: 'C0LAUNCH', text: 'Ahoj' },
    { ...harness.deps, postingEnabled: false }), /^Error: Posting to Slack is not available yet: the Nessie operator /)
  assert.deepEqual([harness.sent.length, harness.loaded.length], [0, 0])
})
