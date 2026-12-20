import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { personDmKey } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import { listUnreadChannelMessages, listUnreadDirectMessages } from '../src/services/unread-direct-messages.js'
import { answerRoomCountedThreads } from './fixtures/room-counted-threads.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-000000000004'
const dmChannelId = '00000000-0000-4000-8000-000000000005'
const dmThreadId = '00000000-0000-4000-8000-000000000006'
const standardChannelId = '00000000-0000-4000-8000-000000000007'
const standardThreadId = '00000000-0000-4000-8000-000000000008'
const unreadMessageId = '00000000-0000-4000-8000-000000000009'
const foreignUserId = '00000000-0000-4000-8000-000000000010'
const visibleAgentId = '00000000-0000-4000-8000-000000000011'
const viewer = { organizationId, teamId, userId }

const channel = (input: {
  dmKey?: string | null
  id: string
  label: string
  threadId: string
  type: 'dm' | 'standard'
}) => ({
  archivedAt: null,
  createdAt: new Date('2026-08-01T00:00:00.000Z'),
  description: null,
  dmKey: input.dmKey !== undefined
    ? input.dmKey
    : input.type === 'dm'
      ? [organizationId, teamId, userId, foreignUserId].join(':')
      : null,
  id: input.id,
  label: input.label,
  organizationId,
  slug: null,
  systemChannelType: null,
  teamId,
  // The room's General thread: `agentId: null`, as the channel list selects it.
  threads: [{ agentId: null, id: input.threadId }],
  members: [{ muted: false, role: 'member' }],
  project: { channelRoot: false, id: projectId, name: 'Nessie' },
  team: {
    name: 'Core',
  },
  topic: null,
  type: input.type,
  updatedAt: new Date('2026-08-01T00:00:00.000Z'),
  visibility: input.type === 'dm' ? 'private' : 'public',
})

const message = {
  agentId: null,
  basisScopes: [],
  content: 'Could you review the proposal?',
  createdAt: new Date('2026-08-31T11:00:00.000Z'),
  deletedAt: null,
  id: unreadMessageId,
  threadId: dmThreadId,
}

const makePrisma = (options: {
  dmKey?: string
  dmLabel?: string
  unreadCount?: number
  restricted?: boolean
} = {}) => {
  const unreadCount = options.unreadCount ?? 2
  const agents = [
    {
      id: visibleAgentId,
      organizationId,
      ownerMembership: { deactivatedAt: null },
      ownerUserId: userId,
      parentAgentId: null,
      systemManaged: false,
    },
    {
      id: '00000000-0000-4000-8000-000000000012',
      organizationId,
      ownerMembership: { deactivatedAt: null },
      ownerUserId: userId,
      parentAgentId: null,
      systemManaged: true,
    },
    {
      id: '00000000-0000-4000-8000-000000000013',
      organizationId,
      ownerMembership: { deactivatedAt: null },
      ownerUserId: userId,
      parentAgentId: visibleAgentId,
      systemManaged: false,
    },
    {
      id: '00000000-0000-4000-8000-000000000014',
      organizationId,
      ownerMembership: { deactivatedAt: null },
      ownerUserId: foreignUserId,
      parentAgentId: null,
      systemManaged: false,
    },
  ]
  return {
    agent: {
      findMany: async (args: {
        select: { id: true }
        where: {
          AND?: Array<{ OR?: Array<{
            ownerMembership?: { deactivatedAt: null }
            ownerUserId?: string
            parentAgentId?: null
          }> }>
          OR?: Array<{
            ownerMembership?: { deactivatedAt: null }
            ownerUserId?: string
            parentAgentId?: null
          }>
          organizationId: string
          systemManaged: boolean
        }
      }) => {
        assert.deepEqual(args.select, { id: true })
        // The shared agent predicate keeps reachability and private visibility
        // as complete sibling fragments. Flatten the modeled stewardship arms
        // from both locations so this fake tracks the production query shape.
        const visibilityArms = [
          ...(args.where.OR ?? []),
          ...(args.where.AND?.flatMap((condition) => condition.OR ?? []) ?? []),
        ]
        return agents
          .filter((agent) =>
            agent.organizationId === args.where.organizationId
            && agent.systemManaged === args.where.systemManaged
            && visibilityArms.some((visibility) =>
              agent.ownerMembership?.deactivatedAt === visibility.ownerMembership?.deactivatedAt
              && agent.ownerUserId === visibility.ownerUserId
              && agent.parentAgentId === visibility.parentAgentId,
            ),
          )
          .map((agent) => ({ id: agent.id }))
      },
    },
    channel: {
      // The inbox asks for direct messages only, inside the channel list's own
      // visibility `where`; it never loads the rest of the sidebar.
      findMany: async (args: { where: { AND?: unknown[]; type?: string } }) => {
        if (args.where.type) assert.equal(args.where.AND?.length, 1)
        return [
          channel({
            dmKey: options.dmKey,
            id: dmChannelId,
            label: options.dmLabel ?? 'Ada Lovelace',
            threadId: dmThreadId,
            type: 'dm',
          }),
          channel({ id: standardChannelId, label: 'general', threadId: standardThreadId, type: 'standard' }),
        ].filter((row) => !args.where.type || row.type === args.where.type)
      },
    },
    message: {
      findMany: async () => [{
        ...message,
        basisScopes: options.restricted
          ? [{ scopeId: foreignUserId, scopeType: 'user' }]
          : [],
      }],
    },
    organizationMember: {
      findFirst: async () => ({ id: 'membership' }),
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) =>
      [userId, foreignUserId].includes(where.id) ? { id: where.id, uoaSub: null } : null },
    organization: {
      // These fixtures model an active no-IdP tenant, whose membership is the
      // local authority. UOA tenants exercise the live resolver separately.
      findUnique: async () => ({ externalOrgId: null }),
    },
    channelMember: {
      findMany: async () => [{ channelId: dmChannelId }],
    },
    guestSetup: { count: async () => 0 },
    teamMember: {
      findMany: async () => [],
    },
    projectMember: {
      findMany: async () => [],
    },
    disclosureGrant: {
      findMany: async () => [],
    },
    $queryRaw: async (query: { sql: string; values?: unknown[] }) => {
      const counted = answerRoomCountedThreads(query)
      if (counted) return counted
      if (query.sql.includes('unread_count')) {
        return [
          { thread_id: dmThreadId, unread_count: BigInt(unreadCount) },
          { thread_id: standardThreadId, unread_count: 7n },
        ]
      }
      assert.doesNotMatch(query.sql, /last_message_at/, 'the inbox never computes sidebar recency')
      assert.match(query.sql, /message_conversation_read_states/)
      assert.match(query.sql, /CROSS JOIN LATERAL/)
      assert.match(query.sql, /LIMIT 1/)
      return unreadCount > 0 ? [{ message_id: unreadMessageId, thread_id: dmThreadId }] : []
    },
  } as unknown as PrismaClient
}

test('the unread direct-message inbox projects the latest unread DM, not channel activity', async () => {
  const items = await listUnreadDirectMessages(makePrisma(), viewer)

  assert.deepEqual(items, [{
    channelId: dmChannelId,
    channelLabel: 'Ada Lovelace',
    latestMessage: {
      content: 'Could you review the proposal?',
      createdAt: '2026-08-31T11:00:00.000Z',
    },
    unreadCount: 2,
  }])
})

test('a disclosure-restricted unread DM leaves the navigation row but never exposes its preview', async () => {
  const items = await listUnreadDirectMessages(
    makePrisma({ restricted: true }),
    viewer,
  )

  assert.deepEqual(items[0]?.latestMessage, {
    content: '',
    createdAt: '2026-08-31T11:00:00.000Z',
    restricted: true,
  })
})

test('the unread direct-message inbox is empty when no direct message is unread', async () => {
  const items = await listUnreadDirectMessages(
    makePrisma({ unreadCount: 0 }),
    viewer,
  )

  assert.deepEqual(items, [])
})

test('a restricted unread entry links to its channel without identifying the message or thread', async () => {
  const items = await listUnreadChannelMessages(makePrisma({ restricted: true }), viewer)

  assert.equal(items[0]?.href, `/channels/${dmChannelId}`)
  assert.equal(items[0]?.latestMessage.content, '')
  assert.equal(items[0]?.latestMessage.restricted, true)
})

test('unread 1:1 human DMs resolve the participant live display name instead of Direct Message', async () => {
  const dmKey = personDmKey({ organizationId, teamId, userIds: [userId, foreignUserId] })
  const prisma = makePrisma({ dmKey, dmLabel: 'Direct Message' })
  const resolvedIds: string[][] = []
  const personDisplays: LivePersonDisplayResolver = {
    invalidateOrganization: () => {},
    resolve: async (_prisma, input) => {
      resolvedIds.push([...input.userIds])
      return [{
        userId: foreignUserId,
        subject: 'uoa_owner',
        displayName: 'Ondra Rafaj',
        email: 'ondra@example.test',
        avatarUrl: null,
        lifecycle: 'ACTIVE',
      }]
    },
  }

  const directItems = await listUnreadDirectMessages(prisma, viewer, personDisplays)
  const channelItems = await listUnreadChannelMessages(prisma, viewer, undefined, personDisplays)

  assert.deepEqual(resolvedIds, [[foreignUserId], [foreignUserId]])
  assert.equal(directItems[0]?.channelLabel, 'Ondra Rafaj')
  assert.equal(channelItems[0]?.channelLabel, 'Ondra Rafaj')
})
