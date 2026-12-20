import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { mapChannelRecord } from '@nessie/team-admin'

import { findOrCreateDmChannel } from '../src/services/channel-dms.js'
import { listChannelsForUser } from '../src/services/channels.js'
import { readChannelForViewer } from '../src/services/channel-directory.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'
const userId = '00000000-0000-4000-8000-00000000000a'
const peerUserId = '00000000-0000-4000-8000-00000000000b'
const channelId = '00000000-0000-4000-8000-000000000010'
const peerChannelId = '00000000-0000-4000-8000-000000000012'
const threadId = '00000000-0000-4000-8000-000000000011'
const peerThreadId = '00000000-0000-4000-8000-000000000013'

const personDisplays: LivePersonDisplayResolver = {
  resolve: async (_prisma, input) =>
    input.userIds.map((id) => ({
      userId: id,
      displayName: id === userId ? 'Ondra Rafaj' : id === peerUserId ? 'Jakub Rafaj' : null,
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
