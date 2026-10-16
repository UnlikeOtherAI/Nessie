import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runReactTool } from './agent-messages.js'

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000001'
const CHANNEL_ID = '00000000-0000-4000-8000-000000000002'
const VIEWER_ID = '00000000-0000-4000-8000-000000000003'
const OTHER_USER_ID = '00000000-0000-4000-8000-000000000004'

const makeContext = (basisScopes: Array<{ scopeId: string; scopeType: string }>) => {
  const createdReactions: unknown[] = []
  const published: unknown[] = []
  const reaction = { id: '00000000-0000-4000-8000-000000000011',
    messageId: '00000000-0000-4000-8000-000000000007', agentId: '00000000-0000-4000-8000-000000000005',
    userId: null, onBehalfOfUserId: VIEWER_ID, emoji: '👀', createdAt: new Date() }
  const context = {
    agentId: '00000000-0000-4000-8000-000000000005',
    agentKind: 'shared',
    actorContext: {
      actionContext: { effectiveUserId: VIEWER_ID },
      actor: { actorId: VIEWER_ID, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORGANIZATION_ID },
    },
    channel: {
      id: CHANNEL_ID,
      organizationId: ORGANIZATION_ID,
      owningTeamId: 'team-1',
      systemChannelType: null,
      visibility: 'private',
    },
    memoryCaptureConfig: {
      pool: {
        query: async (sql: string) => {
          if (sql.includes('FROM channels c')) {
            return { rowCount: 1, rows: [{ id: CHANNEL_ID, projectId: null, teamId: null }] }
          }
          if (sql.includes('FROM agents')) {
            return { rowCount: 1, rows: [{ projectId: null, teamId: null }] }
          }
          if (sql.includes('FROM organization_members')) {
            return { rowCount: 1, rows: [{}] }
          }
          return { rowCount: 0, rows: [] }
        },
      },
    },
    prisma: {
      agent: { findMany: async () => [] },
      // The message is in a private channel. A disclosure grant cannot use the
      // public-channel audience exception for this fixture.
      channel: {
        findFirst: async () => null,
        // The team intersection over the reachable rooms: all in this run's team.
        findMany: async (args?: { where?: { id?: { in?: string[] } } }) =>
          (args?.where?.id?.in ?? []).map((id) => ({ id })),
      },
      channelMember: { findMany: async () => [] },
      disclosureGrant: { findMany: async () => [] },
      message: {
        findFirst: async () => ({
          agentId: '00000000-0000-4000-8000-000000000006',
          basisScopes,
          id: '00000000-0000-4000-8000-000000000007',
          thread: { channelId: CHANNEL_ID, channel: { id: CHANNEL_ID,
            organizationId: ORGANIZATION_ID, systemChannelType: null } },
          threadId: '00000000-0000-4000-8000-000000000008',
        }),
      },
      messageReaction: {
        createMany: async ({ data }: { data: unknown[] }) => {
          createdReactions.push(...data)
          return { count: data.length }
        },
        deleteMany: async () => ({ count: 0 }),
        findFirstOrThrow: async () => reaction,
        findMany: async () => [reaction],
      },
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: { findFirst: async () => ({ id: 'membership' }) },
      productAccountLink: { findUnique: async () => null },
      projectMember: { findMany: async () => [] },
      scopeDisclosureGrant: { findMany: async () => [] },
      teamMember: { findMany: async () => [] },
    },
    realtimeTransport: { publishWs: async (...args: unknown[]) => { published.push(args) },
      publishSse: async (...args: unknown[]) => { published.push(args) } },
    run: {
      id: '00000000-0000-4000-8000-000000000009',
      messageId: '00000000-0000-4000-8000-000000000010',
      threadId: '00000000-0000-4000-8000-000000000008',
      principalUserId: VIEWER_ID,
    },
  } as unknown as BuiltinToolRuntimeContext
  return { context, createdReactions, published }
}

test('react refuses a basis-restricted message despite accessible channel reach', async () => {
  const { context, createdReactions, published } = makeContext([
    { scopeId: OTHER_USER_ID, scopeType: 'user' },
  ])

  await assert.rejects(
    () => runReactTool(context, { emoji: '👀', messageId: '00000000-0000-4000-8000-000000000007' }),
    /Message not found in a conversation this agent can see/,
  )
  assert.deepEqual(createdReactions, [])
  assert.deepEqual(published, [])
})

test('react preserves the unrestricted message outcome', async () => {
  const { context, createdReactions, published } = makeContext([])

  const result = await runReactTool(context, {
    emoji: '👀',
    messageId: '00000000-0000-4000-8000-000000000007',
  })

  assert.equal(result.toolName, 'react')
  assert.equal(createdReactions.length, 1)
  assert.equal(published.length, 2, 'the committed reaction reaches SSE and WS readers')
})

test('unattended mail does not publish a reaction before its notification decision', async () => {
  const { context, createdReactions } = makeContext([])
  context.runContext = { mailAutomation: true } as NonNullable<BuiltinToolRuntimeContext['runContext']>
  const result = await runReactTool(context, {
    emoji: '✅', messageId: '00000000-0000-4000-8000-000000000007',
  })
  assert.equal(result.toolName, 'react')
  assert.deepEqual(createdReactions, [])
})

test('a reaction write failure publishes nothing', async (t) => {
  const { context, published } = makeContext([])
  t.mock.method(context.prisma.messageReaction, 'createMany', async () => { throw new Error('write failed') })
  await assert.rejects(runReactTool(context, {
    emoji: '👀', messageId: '00000000-0000-4000-8000-000000000007',
  }), /write failed/)
  assert.deepEqual(published, [])
})

test('reaction removal selects the acting principal and announces only the removed row ids', async (t) => {
  const { context, published } = makeContext([])
  let lookup: unknown
  let deletion: unknown
  t.mock.method(context.prisma.messageReaction, 'findMany', async (args: unknown) => {
    lookup = args
    return [{ id: '00000000-0000-4000-8000-000000000011',
      messageId: '00000000-0000-4000-8000-000000000007', agentId: context.agentId, userId: null,
      onBehalfOfUserId: VIEWER_ID, emoji: '👀', createdAt: new Date() }]
  })
  t.mock.method(context.prisma.messageReaction, 'deleteMany', async (args: unknown) => {
    deletion = args
    return { count: 1 }
  })
  await runReactTool(context, { emoji: '👀', messageId: '00000000-0000-4000-8000-000000000007', remove: true })
  assert.ok(JSON.stringify(lookup).includes(VIEWER_ID))
  assert.deepEqual(deletion, { where: { id: { in: ['00000000-0000-4000-8000-000000000011'] } } })
  assert.equal(published.length, 2)
  assert.ok(JSON.stringify(published).includes('"operation":"remove"'))
})
