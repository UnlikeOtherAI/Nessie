import assert from 'node:assert/strict'
import test from 'node:test'

import type { Channel, PrismaClient } from '@prisma/client'

import { mapChannelRecord } from '@nessie/team-admin'
import { listChannelsForUser } from '../src/services/channels.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-000000000004'
const channelId = '00000000-0000-4000-8000-000000000005'
const quietChannelId = '00000000-0000-4000-8000-000000000006'
const threadId = '00000000-0000-4000-8000-000000000007'
const quietThreadId = '00000000-0000-4000-8000-000000000008'

const lastMessageAt = new Date('2026-08-10T18:45:00.000Z')

const channelRow = (overrides: Partial<Channel> = {}) => ({
  archivedAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  description: null,
  dmKey: null,
  id: channelId,
  label: 'design',
  organizationId,
  projectId,
  slug: 'design',
  systemChannelType: null,
  teamId,
  topic: 'What we ship',
  type: 'standard',
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  visibility: 'public',
  ...overrides,
})

const teamShape = {
  name: 'Core',
}
const projectShape = { channelRoot: false, id: projectId, name: 'Nessie' }

// The unread walk and the recency aggregate are two distinct queries; the fake
// answers each by the SQL it was handed, which also pins that the recency read
// is genuinely separate from the unread tail scan.
const answerRawQuery = (
  query: { sql: string },
  rows: { unread: unknown[]; lastMessage: unknown[] },
): unknown[] => (query.sql.includes('unread_count') ? rows.unread : rows.lastMessage)

test('the channel list carries lastMessageAt, null for a channel with no messages', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    channel: {
      findMany: async () => [
        {
          ...channelRow(),
          // `agentId: null` is what makes this the room's General thread — the
          // channel list now selects it and pins `defaultThreadId` to it.
          threads: [{ agentId: null, id: threadId }],
          members: [{ role: 'member', muted: false }],
          project: projectShape,
          team: teamShape,
        },
        {
          // A public channel the viewer has not joined.
          ...channelRow({ id: quietChannelId, label: 'empty', slug: 'empty' }),
          threads: [{ agentId: null, id: quietThreadId }],
          members: [],
          project: projectShape,
          team: teamShape,
        },
      ],
    },
    // `viewerCanManage` is batched, not looked up per channel — see
    // `listChannelsForUser`. The viewer is a plain organisation member, so it
    // follows channel membership alone: every member of a channel may change
    // it, and nobody outside it may.
    organizationMember: {
      findFirst: async () => null,
    },
    teamMember: {
      findMany: async () => [],
    },
    $queryRaw: async (query: { sql: string }) =>
      answerRawQuery(query, {
        unread: [
          { thread_id: threadId, unread_count: 3n },
          { thread_id: quietThreadId, unread_count: 0n },
        ],
        // A message-less thread produces no aggregate row at all.
        lastMessage: [{ thread_id: threadId, last_message_at: lastMessageAt }],
      }),
  } as unknown as PrismaClient

  const channels = await listChannelsForUser(prisma, userId, organizationId, { selectedTeamId: teamId })

  assert.equal(channels.length, 2)
  assert.equal(channels[0]?.lastMessageAt, lastMessageAt.toISOString())
  assert.equal(channels[0]?.unreadCount, 3)
  assert.equal(channels[0]?.viewerCanManage, true)
  assert.equal(channels[1]?.lastMessageAt, null)
  assert.equal(channels[1]?.viewerCanManage, false)
})

test('a room is as recent as its newest message in any thread, conversations included', async () => {
  // An agent DM whose talk is all in conversations: its General thread is
  // silent. Reading General alone called it never used, and the sidebar then
  // dropped the agent's own entry from Direct messages once its reader left.
  const conversationId = '00000000-0000-4000-8000-000000000009'
  const olderConversationId = '00000000-0000-4000-8000-00000000000a'
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    channel: {
      findMany: async () => [{
        ...channelRow({ type: 'dm', label: 'Pricing Analyst', slug: null, visibility: 'private' }),
        threads: [
          { agentId: null, id: threadId },
          { agentId: '00000000-0000-4000-8000-00000000000b', id: olderConversationId },
          { agentId: '00000000-0000-4000-8000-00000000000b', id: conversationId },
        ],
        members: [{ role: 'member', muted: false, startWithLatestConversation: true }],
        project: projectShape,
        team: teamShape,
      }],
    },
    organizationMember: { findFirst: async () => null },
    teamMember: { findMany: async () => [] },
    $queryRaw: async (query: { sql: string }) =>
      answerRawQuery(query, {
        unread: [],
        lastMessage: [
          { thread_id: olderConversationId, last_message_at: new Date('2026-08-01T09:00:00.000Z') },
          { thread_id: conversationId, last_message_at: lastMessageAt },
        ],
      }),
  } as unknown as PrismaClient

  const [dm] = await listChannelsForUser(prisma, userId, organizationId, { selectedTeamId: teamId })
  assert.equal(dm?.lastMessageAt, lastMessageAt.toISOString())
  // The General thread still names the room's own feed.
  assert.equal(dm?.defaultThreadId, threadId)
  // And the reader's own landing choice rides the same membership read.
  assert.equal(dm?.startWithLatestConversation, true)
})

test('bound DM management uses the external UOA team role, never the local TeamMember id', async () => {
  const externalTeamId = 'uoa-team-separate-from-local-uuid'
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    channel: {
      findMany: async () => [{
        ...channelRow({ type: 'dm', visibility: 'private' }),
        threads: [{ agentId: null, id: threadId }],
        members: [{ role: 'member', muted: false }],
        project: projectShape,
        team: { ...teamShape, externalTeamId },
        agentBindings: [],
      }],
    },
    organizationMember: { findFirst: async () => { throw new Error('bound role read must not use OrganizationMember') } },
    teamMember: { findMany: async () => { throw new Error('bound role read must not use local TeamMember') } },
    $queryRaw: async (query: { sql: string }) => answerRawQuery(query, {
      unread: [], lastMessage: [],
    }),
  } as unknown as PrismaClient

  const [dm] = await listChannelsForUser(
    prisma, userId, organizationId, { selectedTeamId: teamId }, false,
    { uoaTeamRoles: { [externalTeamId]: 'admin' } },
  )
  assert.equal(dm?.viewerCanManage, true)
})

// `mapChannelRecord` computes `viewerCanManage` via `canModifyChannel`, which
// re-reads the channel by id and then the channel-member, org-member, and
// team-member rows for the viewer. A fake exercising it must model all four
// (see `docs/standards/testing.md` § "Prisma fakes") even in these
// lastMessageAt-focused cases; a missing channel row is enough to make
// `canModifyChannel` return `null`, so `viewerCanManage` comes back `false`.
const noManagementAuthority = {
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  channel: { findUnique: async () => null },
  // `count` answers `viewerIsMember`, which the composer rides on; `findUnique`
  // answers `canModifyChannel`. Two reads, two delegates, both modelled.
  channelMember: { findUnique: async () => null, count: async () => 0 },
  organizationMember: { findFirst: async () => null, findUnique: async () => null },
  teamMember: { findFirst: async () => null, findUnique: async () => null },
}

test('a single channel record carries lastMessageAt too, so a mutation response never blanks it', async () => {
  const prisma = {
    ...noManagementAuthority,
    thread: {
      findFirst: async () => ({ id: threadId }),
    },
    $queryRaw: async (query: { sql: string }) =>
      answerRawQuery(query, {
        unread: [{ thread_id: threadId, unread_count: 0n }],
        lastMessage: [{ thread_id: threadId, last_message_at: lastMessageAt }],
      }),
  } as unknown as PrismaClient

  const record = await mapChannelRecord(
    prisma,
    {
      ...channelRow(),
      project: projectShape,
      team: teamShape,
    } as unknown as Parameters<typeof mapChannelRecord>[1],
    userId,
  )

  assert.equal(record.lastMessageAt, lastMessageAt.toISOString())
  assert.equal(record.viewerCanManage, false)
})

test('a single channel record reports null lastMessageAt for an empty thread', async () => {
  const prisma = {
    ...noManagementAuthority,
    thread: {
      findFirst: async () => ({ id: quietThreadId }),
    },
    $queryRaw: async (query: { sql: string }) =>
      answerRawQuery(query, {
        unread: [{ thread_id: quietThreadId, unread_count: 0n }],
        lastMessage: [],
      }),
  } as unknown as PrismaClient

  const record = await mapChannelRecord(
    prisma,
    {
      ...channelRow({ id: quietChannelId, label: 'empty', slug: 'empty' }),
      project: projectShape,
      team: teamShape,
    } as unknown as Parameters<typeof mapChannelRecord>[1],
    userId,
  )

  assert.equal(record.lastMessageAt, null)
  assert.equal(record.viewerCanManage, false)
})
