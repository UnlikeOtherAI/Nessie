import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { mapChannelRecord } from '@nessie/team-admin'

import {
  createGroupFromDm,
  findOrCreateDmChannel,
  findOrCreatePrivateConversationChannel,
} from '../src/services/channel-dms.js'
import { listChannelsForUser } from '../src/services/channels.js'
import { readChannelForViewer } from '../src/services/channel-directory.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-00000000000a'
const peerUserId = '00000000-0000-4000-8000-00000000000b'
const thirdUserId = '00000000-0000-4000-8000-00000000000c'
const agentId = '00000000-0000-4000-8000-00000000000d'
const channelId = '00000000-0000-4000-8000-000000000010'
const peerChannelId = '00000000-0000-4000-8000-000000000012'
const groupChannelId = '00000000-0000-4000-8000-000000000014'
const emptyGroupChannelId = '00000000-0000-4000-8000-000000000016'
const threadId = '00000000-0000-4000-8000-000000000011'
const peerThreadId = '00000000-0000-4000-8000-000000000013'
const groupThreadId = '00000000-0000-4000-8000-000000000015'
const emptyGroupThreadId = '00000000-0000-4000-8000-000000000017'

const personDisplays: LivePersonDisplayResolver = {
  resolve: async (_prisma, input) =>
    input.userIds.map((id) => ({
      userId: id,
      displayName: id === userId
        ? 'Ondra Rafaj'
        : id === peerUserId
          ? 'Jakub Rafaj'
          : id === thirdUserId
            ? 'Alice Novak'
            : null,
      email: null,
      avatarUrl: null,
      avatarAttachmentId: null,
    })),
}

test('mapChannelRecord applies viewer.label override and falls back to channel.label', async () => {
  const prisma = {
    channelMember: { findUnique: async () => ({ role: 'owner' }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => null },
    teamMember: { findUnique: async () => null },
    thread: { findFirst: async () => ({ id: threadId }) },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const row = {
    archivedAt: null,
    adminOnlyPosting: false,
    createdAt: new Date('2026-12-20T00:00:00.000Z'),
    dashboardId: null,
    decisionPolicy: null,
    deletedAt: null,
    description: null,
    dmKey: `${organizationId}:${teamId}:${userId}:${userId}`,
    id: channelId,
    label: 'Direct Message',
    mandatoryAnnouncements: false,
    organizationId,
    projectId,
    project: { archivedAt: null, channelRoot: false, id: projectId, name: 'Default Project' },
    slug: null,
    systemChannelType: null,
    team: { name: 'FullSend', externalTeamId: null },
    teamId,
    topic: null,
    type: 'dm',
    updatedAt: new Date('2026-12-20T00:00:00.000Z'),
    visibility: 'private',
  } as unknown as Parameters<typeof mapChannelRecord>[1]

  const resolved = await mapChannelRecord(prisma, row, userId, { label: 'Ondra Rafaj' })
  assert.equal(resolved.label, 'Ondra Rafaj')

  const fallback = await mapChannelRecord(prisma, row, userId, { label: '   ' })
  assert.equal(fallback.label, 'Direct Message')
})

test('findOrCreateDmChannel keeps Direct Message in Postgres for UOA orgs while returning live UOA display name', async () => {
  let persistedLabel: string | null = null

  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    team: {
      findUnique: async () => ({
        name: null,
        externalTeamId: 'uoa-team-1',
        project: { channelRoot: false, id: projectId, name: 'Default Project', organizationId },
      }),
    },
    teamMember: { findUnique: async () => null },
    organizationMember: { findUnique: async () => null },
    channelMember: { findUnique: async () => ({ role: 'owner' }) },
    user: {
      findUnique: async () => {
        throw new Error('should not read local user displayName in UOA org')
      },
      findMany: async () => [
        { id: userId, uoaSub: 'sub-ondra', avatarAttachmentId: null, avatarUrl: null },
      ],
    },
    channel: {
      findUnique: async () => null,
      upsert: async (args: { create: { dmKey: string; label: string } }) => {
        persistedLabel = args.create.label
        return {
          archivedAt: null,
          adminOnlyPosting: false,
          createdAt: new Date('2026-12-20T00:00:00.000Z'),
          dashboardId: null,
          decisionPolicy: null,
          deletedAt: null,
          description: null,
          dmKey: args.create.dmKey,
          id: channelId,
          label: args.create.label,
          mandatoryAnnouncements: false,
          organizationId,
          projectId,
          project: { archivedAt: null, channelRoot: false, id: projectId, name: 'Default Project' },
          slug: null,
          systemChannelType: null,
          team: { name: null, externalTeamId: 'uoa-team-1' },
          teamId,
          topic: null,
          type: 'dm',
          updatedAt: new Date('2026-12-20T00:00:00.000Z'),
          visibility: 'private',
        }
      },
    },
    thread: { findFirst: async () => ({ id: threadId }) },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const identityDirectory: UoaIdentityDirectory = {
    listTeamMembers: async () => [
      {
        uoaSub: 'sub-ondra',
        displayName: 'Ondra Rafaj',
        email: 'ondra@example.com',
        avatarUrl: null,
        orgRole: 'owner',
        teamRole: 'admin',
        status: 'ACTIVE',
      },
    ],
  } as unknown as UoaIdentityDirectory

  const record = await findOrCreateDmChannel(prisma, {
    organizationId,
    teamId,
    currentUserId: userId,
    targetUserId: userId,
    identityDirectory,
  })

  assert.equal(persistedLabel, 'Direct Message')
  assert.equal(record?.label, 'Ondra Rafaj')
  assert.equal(record?.dmUserId, userId)
})

test('listChannelsForUser projects live person display names onto self-DM and 1:1 DM labels', async () => {
  const prisma = {
    channel: {
      findMany: async () => [
        {
          id: channelId,
          label: 'Direct Message',
          slug: null,
          type: 'dm',
          systemChannelType: null,
          dmKey: `${organizationId}:${teamId}:${userId}:${userId}`,
          visibility: 'private',
          adminOnlyPosting: false,
          mandatoryAnnouncements: false,
          organizationId,
          teamId,
          topic: null,
          description: null,
          decisionPolicy: null,
          archivedAt: null,
          createdAt: new Date('2026-12-20T00:00:00.000Z'),
          updatedAt: new Date('2026-12-20T00:00:00.000Z'),
          threads: [{ agentId: null, id: threadId }],
          members: [{ role: 'owner', muted: false, startWithLatestConversation: false }],
          agentBindings: [],
          project: { channelRoot: false, id: projectId, name: 'Default Project', archivedAt: null },
          team: { name: 'FullSend', externalTeamId: null },
        },
        {
          id: peerChannelId,
          label: 'Direct Message',
          slug: null,
          type: 'dm',
          systemChannelType: null,
          dmKey: `${organizationId}:${teamId}:${userId}:${peerUserId}`,
          visibility: 'private',
          adminOnlyPosting: false,
          mandatoryAnnouncements: false,
          organizationId,
          teamId,
          topic: null,
          description: null,
          decisionPolicy: null,
          archivedAt: null,
          createdAt: new Date('2026-12-20T00:01:00.000Z'),
          updatedAt: new Date('2026-12-20T00:01:00.000Z'),
          threads: [{ agentId: null, id: peerThreadId }],
          members: [{ role: 'member', muted: false, startWithLatestConversation: false }],
          agentBindings: [],
          project: { channelRoot: false, id: projectId, name: 'Default Project', archivedAt: null },
          team: { name: 'FullSend', externalTeamId: null },
        },
      ],
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ role: 'owner' }) },
    teamMember: { findMany: async () => [] },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const listed = await listChannelsForUser(
    prisma,
    userId,
    organizationId,
    { selectedTeamId: teamId },
    false,
    { personDisplays },
  )

  assert.equal(listed[0]?.label, 'Ondra Rafaj')
  assert.equal(listed[0]?.dmUserId, userId)
  assert.equal(listed[1]?.label, 'Jakub Rafaj')
  assert.equal(listed[1]?.dmUserId, peerUserId)
})

test('readChannelForViewer projects live person display name onto a self-DM', async () => {
  const prisma = {
    channel: {
      findUnique: async () => ({
        archivedAt: null,
        adminOnlyPosting: false,
        createdAt: new Date('2026-12-20T00:00:00.000Z'),
        dashboardId: null,
        decisionPolicy: null,
        deletedAt: null,
        description: null,
        dmKey: `${organizationId}:${teamId}:${userId}:${userId}`,
        id: channelId,
        label: 'Direct Message',
        mandatoryAnnouncements: false,
        members: [{ userId }],
        organizationId,
        projectId,
        project: { archivedAt: null, channelRoot: false, id: projectId, name: 'Default Project' },
        slug: null,
        systemChannelType: null,
        team: { name: 'FullSend', externalTeamId: null },
        teamId,
        topic: null,
        type: 'dm',
        updatedAt: new Date('2026-12-20T00:00:00.000Z'),
        visibility: 'private',
      }),
    },
    channelMember: { findUnique: async () => ({ role: 'owner' }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => null },
    teamMember: { findUnique: async () => null },
    thread: { findFirst: async () => ({ id: threadId }) },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const entry = await readChannelForViewer(
    prisma,
    { isOrganizationAdmin: true, organizationId, teamId, userId, personDisplays },
    channelId,
  )

  assert.equal(entry?.access, 'full')
  if (entry?.access === 'full') {
    assert.equal(entry.channel.label, 'Ondra Rafaj')
    assert.equal(entry.channel.dmUserId, userId)
  }
})

test('listChannelsForUser hydrates UOA group DM Private chat labels from live people and non-PA agents', async () => {
  const unknownUserId = '00000000-0000-4000-8000-000000000099'
  const prisma = {
    channel: {
      findMany: async () => [
        {
          id: groupChannelId,
          label: 'Private chat',
          slug: null,
          type: 'dm',
          systemChannelType: null,
          dmKey: `${organizationId}:${teamId}:group:${userId}:${peerUserId}:${thirdUserId}:agents:${agentId}`,
          visibility: 'private',
          adminOnlyPosting: false,
          mandatoryAnnouncements: false,
          organizationId,
          teamId,
          topic: null,
          description: null,
          decisionPolicy: null,
          archivedAt: null,
          createdAt: new Date('2026-12-20T00:00:00.000Z'),
          updatedAt: new Date('2026-12-20T00:00:00.000Z'),
          threads: [{ agentId: null, id: groupThreadId }],
          members: [{ role: 'owner', muted: false, startWithLatestConversation: false }],
          agentBindings: [],
          project: { channelRoot: false, id: projectId, name: 'Default Project', archivedAt: null },
          team: { name: null, externalTeamId: 'uoa-team-1' },
        },
        {
          id: emptyGroupChannelId,
          label: 'Private chat',
          slug: null,
          type: 'dm',
          systemChannelType: null,
          dmKey: `${organizationId}:${teamId}:group:${userId}:${unknownUserId}:agents`,
          visibility: 'private',
          adminOnlyPosting: false,
          mandatoryAnnouncements: false,
          organizationId,
          teamId,
          topic: null,
          description: null,
          decisionPolicy: null,
          archivedAt: null,
          createdAt: new Date('2026-12-20T00:01:00.000Z'),
          updatedAt: new Date('2026-12-20T00:01:00.000Z'),
          threads: [{ agentId: null, id: emptyGroupThreadId }],
          members: [{ role: 'member', muted: false, startWithLatestConversation: false }],
          agentBindings: [],
          project: { channelRoot: false, id: projectId, name: 'Default Project', archivedAt: null },
          team: { name: null, externalTeamId: 'uoa-team-1' },
        },
      ],
    },
    agent: {
      findMany: async () => [{ id: agentId, name: 'Planner' }],
    },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    organizationMember: { findFirst: async () => null },
    teamMember: { findMany: async () => [] },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const listed = await listChannelsForUser(
    prisma,
    userId,
    organizationId,
    { selectedTeamId: teamId },
    false,
    { personDisplays },
  )

  assert.equal(listed[0]?.isGroupDm, true)
  assert.equal(listed[0]?.label, 'Alice Novak, Jakub Rafaj, Planner')
  assert.equal(listed[1]?.isGroupDm, true)
  assert.equal(listed[1]?.label, 'Private chat')
})

test('readChannelForViewer hydrates a group DM Private chat label without mutating Postgres', async () => {
  const prisma = {
    channel: {
      findUnique: async () => ({
        archivedAt: null,
        adminOnlyPosting: false,
        createdAt: new Date('2026-12-20T00:00:00.000Z'),
        dashboardId: null,
        decisionPolicy: null,
        deletedAt: null,
        description: null,
        dmKey: `${organizationId}:${teamId}:group:${userId}:${peerUserId}:${thirdUserId}:agents:${agentId}`,
        id: groupChannelId,
        label: 'Private chat',
        mandatoryAnnouncements: false,
        members: [{ userId }, { userId: peerUserId }, { userId: thirdUserId }],
        organizationId,
        projectId,
        project: { archivedAt: null, channelRoot: false, id: projectId, name: 'Default Project' },
        slug: null,
        systemChannelType: null,
        team: { name: null, externalTeamId: null },
        teamId,
        topic: null,
        type: 'dm',
        updatedAt: new Date('2026-12-20T00:00:00.000Z'),
        visibility: 'private',
      }),
    },
    agent: { findMany: async () => [{ id: agentId, name: 'Planner' }] },
    channelMember: { findUnique: async () => ({ role: 'owner' }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => null },
    teamMember: { findUnique: async () => null },
    thread: { findFirst: async () => ({ id: groupThreadId }) },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const entry = await readChannelForViewer(
    prisma,
    { isOrganizationAdmin: true, organizationId, teamId, userId, personDisplays },
    groupChannelId,
  )

  assert.equal(entry?.access, 'full')
  if (entry?.access === 'full') {
    assert.equal(entry.channel.isGroupDm, true)
    assert.equal(entry.channel.label, 'Alice Novak, Jakub Rafaj, Planner')
  }
})

test('findOrCreatePrivateConversationChannel and createGroupFromDm keep Private chat in Postgres for UOA orgs while returning live participant names', async () => {
  const persistedLabels: string[] = []

  const identityDirectory: UoaIdentityDirectory = {
    listTeamMembers: async () => [
      {
        uoaSub: 'sub-ondra',
        displayName: 'Ondra Rafaj',
        email: 'ondra@example.com',
        avatarUrl: null,
        orgRole: 'owner',
        teamRole: 'admin',
        status: 'ACTIVE',
      },
      {
        uoaSub: 'sub-jakub',
        displayName: 'Jakub Rafaj',
        email: 'jakub@example.com',
        avatarUrl: null,
        orgRole: 'member',
        teamRole: 'member',
        status: 'ACTIVE',
      },
      {
        uoaSub: 'sub-alice',
        displayName: 'Alice Novak',
        email: 'alice@example.com',
        avatarUrl: null,
        orgRole: 'member',
        teamRole: 'member',
        status: 'ACTIVE',
      },
    ],
  } as unknown as UoaIdentityDirectory

  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    team: {
      findUnique: async () => ({
        name: null,
        externalTeamId: 'uoa-team-1',
        project: { channelRoot: false, id: projectId, name: 'Default Project', organizationId },
      }),
    },
    teamMember: { findUnique: async () => null },
    organizationMember: { findUnique: async () => null },
    channelMember: {
      findUnique: async () => ({ role: 'owner' }),
      findMany: async () => [{ userId }, { userId: peerUserId }],
    },
    agent: { findMany: async () => [{ id: agentId, name: 'Planner' }] },
    user: {
      findMany: async () => [
        { id: userId, uoaSub: 'sub-ondra', avatarAttachmentId: null, avatarUrl: null },
        { id: peerUserId, uoaSub: 'sub-jakub', avatarAttachmentId: null, avatarUrl: null },
        { id: thirdUserId, uoaSub: 'sub-alice', avatarAttachmentId: null, avatarUrl: null },
      ],
    },
    channel: {
      findUniqueOrThrow: async () => ({
        id: peerChannelId,
        organizationId,
        projectId,
        teamId,
        agentBindings: [{ agentId, agent: { agentKind: 'shared', name: 'Planner' } }],
      }),
      upsert: async (args: { create: { dmKey: string; label: string } }) => {
        persistedLabels.push(args.create.label)
        return {
          archivedAt: null,
          adminOnlyPosting: false,
          createdAt: new Date('2026-12-20T00:00:00.000Z'),
          dashboardId: null,
          decisionPolicy: null,
          deletedAt: null,
          description: null,
          dmKey: args.create.dmKey,
          id: groupChannelId,
          label: args.create.label,
          mandatoryAnnouncements: false,
          organizationId,
          projectId,
          project: { archivedAt: null, channelRoot: false, id: projectId, name: 'Default Project' },
          slug: null,
          systemChannelType: null,
          team: { name: null, externalTeamId: 'uoa-team-1' },
          teamId,
          topic: null,
          type: 'dm',
          updatedAt: new Date('2026-12-20T00:00:00.000Z'),
          visibility: 'private',
        }
      },
    },
    thread: { findFirst: async () => ({ id: groupThreadId }) },
    $queryRaw: async () => [],
  } as unknown as PrismaClient

  const created = await findOrCreatePrivateConversationChannel(prisma, {
    agentIds: [agentId],
    currentUserId: userId,
    identityDirectory,
    organizationId,
    teamId,
    userIds: [peerUserId, thirdUserId],
  })
  assert.equal(created?.label, 'Alice Novak, Jakub Rafaj, Planner')

  const expanded = await createGroupFromDm(prisma, {
    currentUserId: userId,
    dmChannelId: peerChannelId,
    identityDirectory,
    newUserId: thirdUserId,
  })
  assert.equal(expanded?.label, 'Alice Novak, Jakub Rafaj, Planner')
  assert.deepEqual(persistedLabels, ['Private chat', 'Private chat'])
})
