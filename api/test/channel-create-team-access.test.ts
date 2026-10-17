import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  ChannelProjectAccessError,
  ChannelTeamAccessError,
  createChannelForUser,
} from '@nessie/team-admin'

/**
 * A team is the unit people are members of, so an organisation membership does
 * not entitle somebody to place a channel in an arbitrary team named in the
 * request body. Against a real database because the rule is four rows —
 * `TeamMember`, `ProjectMember`, the organisation role, and the team's own
 * `systemManaged` flag.
 */

const suite = 'c93e'
const orgId = `00000000-0000-4000-8000-${suite}00000001`
const projectId = `00000000-0000-4000-8000-${suite}00000002`
const teamId = `00000000-0000-4000-8000-${suite}00000003`

const teamMemberUserId = `00000000-0000-4000-8000-${suite}00000010`
const projectMemberUserId = `00000000-0000-4000-8000-${suite}00000011`
const orgAdminUserId = `00000000-0000-4000-8000-${suite}00000012`
const strangerUserId = `00000000-0000-4000-8000-${suite}00000013`

const userIds = [teamMemberUserId, projectMemberUserId, orgAdminUserId, strangerUserId]
const localEntitlementDeps = { uoaConfigured: false } as const

const dbTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `chan-team-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Channel team ${index}`,
      email: `chan-team-${suite}-${index}@test.local`,
      id,
    })),
  })
  await prisma.organizationMember.createMany({
    data: userIds.map((userId) => ({
      organizationId: orgId,
      role: userId === orgAdminUserId ? 'admin' : 'member',
      userId,
    })),
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  await prisma.teamMember.createMany({ data: [
    { teamId, role: 'member', userId: teamMemberUserId },
    { teamId, role: 'member', userId: orgAdminUserId },
  ] })
  await prisma.projectMember.create({
    data: { projectId, role: 'member', userId: projectMemberUserId },
  })
}

const cleanup = async (prisma: PrismaClient) => {
  await prisma.channelMember.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.channel.deleteMany({ where: { organizationId: orgId } })
  await prisma.teamMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.projectMember.deleteMany({ where: { userId: { in: userIds } } })
  // A team's channel root names its team; release it before the team goes.
  await prisma.project.updateMany({ where: { organizationId: orgId }, data: { teamId: null } })
  await prisma.team.deleteMany({ where: { projectId } })
  await prisma.project.deleteMany({ where: { organizationId: orgId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    await run(prisma)
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

const create = (prisma: PrismaClient, userId: string, label: string) =>
  createChannelForUser(prisma, {
    label,
    organizationId: orgId,
    selectedTeamId: teamId,
    entitlementDeps: localEntitlementDeps,
    projectId,
    teamId,
    userId,
    visibility: 'public',
  })

dbTest('an organisation member with no standing in the team is refused', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(
      create(prisma, strangerUserId, 'stranger'),
      (error: unknown) => error instanceof ChannelTeamAccessError,
    )
    assert.equal(await prisma.channel.count({ where: { organizationId: orgId } }), 0)
  })
})

dbTest('project grants do not replace team membership, and a selected-team admin may place a room', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(
      create(prisma, projectMemberUserId, 'by-project-member'),
      (error: unknown) => error instanceof ChannelTeamAccessError,
    )
    const channel = await create(prisma, orgAdminUserId, 'by-org-admin')
    assert.equal(channel?.label, 'by-org-admin')
    assert.equal(await prisma.channel.count({ where: { organizationId: orgId } }), 1)
  })
})

// Adding a room to an existing project changes that project, so standing in the
// project's team is not enough: the project's own gate (`canModifyProject`)
// decides. A team member who is not in the project is refused.
dbTest('a team member outside the project cannot add a channel to it', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(
      create(prisma, teamMemberUserId, 'by-team-member'),
      (error: unknown) => error instanceof ChannelProjectAccessError,
    )
    assert.equal(await prisma.channel.count({ where: { organizationId: orgId } }), 0)
  })
})

dbTest('a shared channel lands in the selected team’s channel root', async () => {
  await withDb(async (prisma) => {
    await assert.rejects(
      createChannelForUser(prisma, {
        label: 'shared-by-stranger',
        organizationId: orgId,
        selectedTeamId: teamId,
        entitlementDeps: localEntitlementDeps,
        scope: 'standalone',
        userId: strangerUserId,
        visibility: 'public',
      }),
      (error: unknown) => error instanceof ChannelTeamAccessError,
    )
    const channel = await createChannelForUser(prisma, {
      label: 'shared-by-team-member',
      organizationId: orgId,
      selectedTeamId: teamId,
      entitlementDeps: localEntitlementDeps,
      scope: 'standalone',
      userId: teamMemberUserId,
      visibility: 'public',
    })
    assert.equal(channel?.label, 'shared-by-team-member')
    const placed = await prisma.channel.findUniqueOrThrow({
      where: { id: channel!.id }, select: { project: { select: { channelRoot: true, teamId: true } } },
    })
    assert.deepEqual(placed.project, { channelRoot: true, teamId })
    // Without a selected team there is no root to place it in.
    assert.equal(await createChannelForUser(prisma, {
      label: 'shared-nowhere',
      organizationId: orgId,
      selectedTeamId: '00000000-0000-0000-0000-000000000000',
      entitlementDeps: localEntitlementDeps,
      scope: 'standalone',
      userId: teamMemberUserId,
      visibility: 'public',
    }), null)
  })
})
