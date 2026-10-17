import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  ChannelSlugConflictError,
  createChannelForUser,
} from '../src/index.js'

const IDS = {
  channel: '00000000-0000-4000-8000-000000000001',
  organization: '00000000-0000-4000-8000-000000000002',
  project: '00000000-0000-4000-8000-000000000003',
  team: '00000000-0000-4000-8000-000000000004',
  thread: '00000000-0000-4000-8000-000000000005',
  user: '00000000-0000-4000-8000-000000000006',
  /** The selected team, whose channel root a standalone channel lands in. */
  selectedTeam: '00000000-0000-4000-8000-000000000007',
} as const

const createStandalonePrisma = (slugTaken = false) => {
  let createdProject = false
  let createdTeam = false
  let channelCreateData: Record<string, unknown> | undefined
  let seededChannelNames: string[] = []

  // The root is resolved project first, then its team by name, then "has
  // this root ever held a standard channel" — a fresh organisation answers
  // nothing to each, so the ensure creates all three.
  const transaction = {
    $executeRaw: async () => 0,
    channel: {
      count: async () => 0,
      createMany: async ({ data }: { data: Array<{ label: string; slug: string }> }) => {
        seededChannelNames = data.map((row) => row.slug)
        return { count: data.length }
      },
    },
    project: {
      create: async () => {
        createdProject = true
        return { id: IDS.project }
      },
      findFirst: async () => null,
    },
    team: {
      create: async () => {
        createdTeam = true
        return { id: IDS.team }
      },
      // The selected team is a real team of the organisation; the root's own
      // team, looked up by name, is not there yet.
      findFirst: async ({ where }: { where: { id?: string } }) =>
        where.id === IDS.selectedTeam ? { id: IDS.selectedTeam } : null,
    },
  }

  const prisma = {
    $queryRaw: async () => [],
    $transaction: async (callback: (value: typeof transaction) => unknown) => callback(transaction),
    channel: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        channelCreateData = data
        return {
          archivedAt: null,
          createdAt: new Date('2026-08-20T10:00:00.000Z'),
          dmKey: null,
          id: IDS.channel,
          label: 'general',
          adminOnlyPosting: false,
          mandatoryAnnouncements: false,
          organizationId: IDS.organization,
          projectId: IDS.project,
          project: { channelRoot: true, id: IDS.project, name: 'Standalone channels' },
          slug: 'general',
          systemChannelType: null,
          team: {
            name: 'Standalone channels',
          },
          teamId: IDS.team,
          type: 'standard',
          updatedAt: new Date('2026-08-20T10:00:00.000Z'),
          visibility: 'public',
        }
      },
      findFirst: async () => slugTaken ? { id: IDS.channel } : null,
      // `mapChannelRecord` computes `viewerCanManage` through `canModifyChannel`,
      // which re-reads the channel row and the viewer's three memberships.
      findUnique: async () => ({
        id: IDS.channel,
        organizationId: IDS.organization,
        systemChannelType: null,
        teamId: IDS.team,
      }),
    },
    channelMember: {
      // The creator is written as the channel owner (asserted below), so the
      // membership the manage predicate reads back is that owner row.
      findUnique: async () => ({ role: 'owner' }),
      // `mapChannelRecord` also answers `viewerIsMember` for the composer, and
      // counts rather than re-reading the row above. The creator is in the
      // channel they just made, so this is one.
      count: async () => 1,
    },
    organizationMember: {
      findFirst: async () => ({ role: 'member' }),
      findUnique: async () => ({ role: 'member' }),
    },
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    team: {
      findUnique: async () => ({ externalTeamId: null }),
      findFirst: async ({ where }: { where: { id: string } }) => where.id === IDS.selectedTeam
        ? { id: IDS.selectedTeam, externalOrgId: null, externalTeamId: null,
            project: { organization: { externalOrgId: null } } }
        : null,
    },
    teamMember: {
      findFirst: async () => null,
      findUnique: async () => ({ userId: IDS.user }),
    },
    thread: {
      findFirst: async () => ({ id: IDS.thread }),
    },
  } as unknown as PrismaClient

  return {
    createdProject: () => createdProject,
    createdTeam: () => createdTeam,
    getChannelCreateData: () => channelCreateData,
    prisma,
    seededChannelNames: () => seededChannelNames,
  }
}

test('standalone channels use the selected team’s channel root', async () => {
  const fake = createStandalonePrisma()

  const created = await createChannelForUser(fake.prisma, {
    label: 'General',
    organizationId: IDS.organization,
    selectedTeamId: IDS.selectedTeam,
    scope: 'standalone',
    userId: IDS.user,
    entitlementDeps: { uoaConfigured: false },
    visibility: 'public',
  })

  assert.equal(fake.createdProject(), true)
  assert.equal(fake.createdTeam(), true)
  assert.deepEqual(fake.seededChannelNames(), ['general', 'random'])
  assert.deepEqual(fake.getChannelCreateData(), {
    label: 'general',
    slug: 'general',
    organizationId: IDS.organization,
    projectId: IDS.project,
    teamId: IDS.team,
    visibility: 'public',
    members: { create: { userId: IDS.user, role: 'owner' } },
  })
  assert.equal(created?.scope, 'standalone')
  // The creator is the channel owner, so the record they get back says they
  // may manage it.
  assert.equal(created?.viewerCanManage, true)
})

test('a duplicate standalone slug names its own scope', async () => {
  const fake = createStandalonePrisma(true)

  await assert.rejects(
    createChannelForUser(fake.prisma, {
      label: 'General',
      organizationId: IDS.organization,
      selectedTeamId: IDS.selectedTeam,
      scope: 'standalone',
      userId: IDS.user,
      entitlementDeps: { uoaConfigured: false },
      visibility: 'public',
    }),
    (error: unknown) => error instanceof ChannelSlugConflictError
      && error.message === 'A standalone channel with slug "general" already exists',
  )
})

test('an unknown selected team does not create a standalone channel root', async () => {
  const fake = createStandalonePrisma()

  const created = await createChannelForUser(fake.prisma, {
    label: 'Nowhere',
    organizationId: IDS.organization,
    selectedTeamId: '00000000-0000-4000-8000-000000000099',
    scope: 'standalone',
    userId: IDS.user,
    entitlementDeps: { uoaConfigured: false },
    visibility: 'public',
  })

  assert.equal(created, null)
  assert.equal(fake.createdProject(), false)
  assert.equal(fake.createdTeam(), false)
  assert.equal(fake.getChannelCreateData(), undefined)
})
