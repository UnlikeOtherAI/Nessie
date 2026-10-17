import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { ChannelRecordSchema } from '../src/contracts/team.js'

import {
  createGroupFromDm,
  findOrCreateDmChannel,
} from '../src/services/channel-dms.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-00000000000a'
const otherUserId = '00000000-0000-4000-8000-00000000000b'
const channelId = '00000000-0000-4000-8000-000000000010'
const threadId = '00000000-0000-4000-8000-000000000011'
const legacyChannelId = '00000000-0000-4000-8000-000000000012'
const hiddenHomeTeamId = '00000000-0000-4000-8000-000000000013'

// The channel projection reads these delegates even for DMs, where
// announcement controls remain unavailable.
const announcementRead = {
  organization: { findUnique: async () => ({ externalOrgId: null }) },
  teamMember: {
    findUnique: async () => null,
    findMany: async () => [
      { role: 'owner', user: { id: userId, displayName: 'Owner', email: null, avatarUrl: null,
        avatarAttachmentId: null, organizationMembers: [{ role: 'owner' }] } },
      { role: 'member', user: { id: otherUserId, displayName: 'Member', email: null, avatarUrl: null,
        avatarAttachmentId: null, organizationMembers: [{ role: 'member' }] } },
    ],
  },
}

const localTeamBinding = {
  findFirst: async () => ({ externalOrgId: null, externalTeamId: null,
    project: { organization: { externalOrgId: null } } }),
}

type ChannelUpsertArgs = {
  create: {
    defaultTitleKind: 'direct_message' | 'group_conversation'
    dmKey: string
    label: string
    members: { create: Array<{ userId: string }> }
    projectId: string
  }
}

test('findOrCreateDmChannel creates a one-member self DM', async () => {
  let upsertArgs: ChannelUpsertArgs | null = null

  const prisma = {
    ...announcementRead,
    // `mapChannelRecord` also answers `viewerIsMember` — the field the composer
    // rides on — with a `channelMember.count`. A DM's participants are written
    // by the upsert under test, so the viewer is in it.
    channelMember: { count: async () => 1 },
    organizationMember: {
      findUnique: async () => null,
      count: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.includes(userId) ? 1 : 0,
      // `mapChannelRecord`'s `viewerCanManageAgents` asks whether this viewer
      // may place an AGENT here — the organisation owner role plus channel
      // membership, which the binding routes require and `canModifyChannel`
      // does not cover. A fake that omits the delegate fails with a TypeError
      // rather than a wrong answer, so the read is modelled.
      findFirst: async () => null,
    },
    user: {
      findUnique: async () => ({ displayName: 'Owner' }),
    },
    team: {
      ...localTeamBinding,
      findUnique: async () => ({
        name: 'Default Team',
        project: {
          id: projectId,
          name: 'Default Project',
          organizationId,
        },
      }),
    },
    channel: {
      findUnique: async () => null,
      upsert: async (args: ChannelUpsertArgs) => {
        upsertArgs = args
        return {
          archivedAt: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          defaultTitleKind: args.create.defaultTitleKind,
          description: null,
          dmKey: args.create.dmKey,
          id: channelId,
          label: args.create.label,
          organizationId,
          projectId,
          project: { channelRoot: false, id: projectId, name: 'Default Project' },
          systemChannelType: null,
          team: {
            name: 'Default Team',
            project: { id: projectId, name: 'Default Project' },
          },
          teamId,
          topic: null,
          type: 'dm',
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          visibility: 'private',
        }
      },
      findUniqueOrThrow: async () => {
        throw new Error('unexpected existing DM lookup')
      },
    },
    thread: {
      findFirst: async () => ({ id: threadId }),
    },
    $queryRaw: async () => [{ thread_id: threadId, unread_count: 0 }],
  } as unknown as PrismaClient

  const channel = await findOrCreateDmChannel(prisma, {
    currentUserId: userId,
    organizationId,
    targetUserId: userId,
    teamId,
  })

  assert.ok(channel)
  assert.equal(channel.id, channelId)
  assert.equal(channel.label, 'Direct Message')
  assert.equal(channel.defaultTitleKind, 'direct_message')
  assert.equal(ChannelRecordSchema.parse(channel).defaultTitleKind, 'direct_message')
  assert.equal(upsertArgs?.create.defaultTitleKind, 'direct_message')
  assert.equal(upsertArgs?.create.dmKey, `${organizationId}:${teamId}:${userId}:${userId}`)
  assert.deepEqual(upsertArgs?.create.members.create, [{ userId }])
  assert.equal(upsertArgs?.create.projectId, projectId)
})

test('findOrCreateDmChannel refuses an organization member outside the selected team', async () => {
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    team: {
      findFirst: async () => ({ externalOrgId: null, externalTeamId: null,
        project: { organization: { externalOrgId: null } } }),
      findUnique: async () => ({ project: { id: projectId, organizationId } }),
    },
    teamMember: {
      findMany: async () => [{ role: 'owner', user: { id: userId, displayName: 'Owner', email: null,
        avatarUrl: null, avatarAttachmentId: null, organizationMembers: [{ role: 'owner' }] } }],
    },
    organizationMember: {
      count: async () => { throw new Error('DM admission must not use organization membership') },
    },
  } as unknown as PrismaClient

  const channel = await findOrCreateDmChannel(prisma, {
    currentUserId: userId,
    organizationId,
    targetUserId: otherUserId,
    teamId,
  })

  assert.equal(channel, null)
})

test('createGroupFromDm checks recipients in the channel project team, not its hidden home team', async () => {
  let rosterTeamId: string | null = null
  const prisma = {
    channel: {
      findUniqueOrThrow: async () => ({
        organizationId,
        teamId: hiddenHomeTeamId,
        project: { teamId },
        agentBindings: [],
      }),
    },
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        rosterTeamId = where.id
        return where.id === teamId
          ? { externalOrgId: null, externalTeamId: null,
            project: { organization: { externalOrgId: null } } }
          : null
      },
    },
    teamMember: {
      findMany: async () => [
        { role: 'member', user: { id: userId, displayName: 'Owner', email: null, avatarUrl: null,
          avatarAttachmentId: null, organizationMembers: [{ role: 'member' }] } },
      ],
    },
  } as unknown as PrismaClient

  const result = await createGroupFromDm(prisma, {
    currentUserId: userId,
    dmChannelId: channelId,
    newUserId: otherUserId,
  })

  assert.equal(result, null)
  assert.equal(rosterTeamId, teamId)
})

test('findOrCreateDmChannel migrates a legacy one-member self DM key', async () => {
  let updateArgs: { data: { dmKey?: string; projectId?: string }; where: { id: string } } | null =
    null
  const legacyDmKey = `${organizationId}:${teamId}:${userId}`
  const canonicalDmKey = `${organizationId}:${teamId}:${userId}:${userId}`

  const channelRecord = (id: string, dmKey: string) => ({
    archivedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    description: null,
    dmKey,
    id,
    label: 'Owner',
    organizationId,
    projectId,
    project: { channelRoot: false, id: projectId, name: 'Default Project' },
    slug: null,
    systemChannelType: null,
    team: {
      name: 'Default Team',
      project: { id: projectId, name: 'Default Project' },
    },
    teamId,
    topic: null,
    type: 'dm',
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    visibility: 'private',
  })

  const prisma = {
    ...announcementRead,
    organizationMember: {
      findUnique: async () => null,
      count: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.includes(userId) ? 1 : 0,
      // `mapChannelRecord` computes `viewerCanManage` via `canModifyChannel`,
      // which re-reads the channel's own membership rows for the viewer —
      // none of them grant management here. See `channel-last-message.test.ts`
      // for the fuller version of this fake and why each delegate is needed.
      findFirst: async () => null,
    },
    user: {
      findUnique: async () => ({ displayName: 'Owner' }),
    },
    team: {
      ...localTeamBinding,
      findUnique: async () => ({
        name: 'Default Team',
        project: {
          id: projectId,
          name: 'Default Project',
          organizationId,
        },
      }),
    },
    teamMember: {
      findFirst: async () => null,
      findUnique: async () => null,
      findMany: async () => [
        { role: 'owner', user: { id: userId, displayName: 'Owner', email: null, avatarUrl: null,
          avatarAttachmentId: null, organizationMembers: [{ role: 'owner' }] } },
      ],
    },
    channelMember: {
      findUnique: async () => null,
      // `mapChannelRecord` answers `viewerIsMember` with a count.
      count: async () => 0,
    },
    channel: {
      findUnique: async () => channelRecord(legacyChannelId, legacyDmKey),
      update: async (args: { data: { dmKey?: string; projectId?: string }; where: { id: string } }) => {
        updateArgs = args
        return channelRecord(legacyChannelId, canonicalDmKey)
      },
      upsert: async () => {
        throw new Error('unexpected self DM upsert')
      },
      findUniqueOrThrow: async () => {
        throw new Error('unexpected existing DM lookup')
      },
    },
    thread: {
      findFirst: async () => ({ id: threadId }),
    },
    $queryRaw: async () => [{ thread_id: threadId, unread_count: 0 }],
  } as unknown as PrismaClient

  const channel = await findOrCreateDmChannel(prisma, {
    currentUserId: userId,
    organizationId,
    targetUserId: userId,
    teamId,
  })

  assert.equal(channel?.id, legacyChannelId)
  assert.equal(updateArgs?.where.id, legacyChannelId)
  assert.equal(updateArgs?.data.dmKey, canonicalDmKey)
  assert.equal(updateArgs?.data.projectId, projectId)
})
