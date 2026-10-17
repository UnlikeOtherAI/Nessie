import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

export const suite = 'b7d2'
export const orgId = `00000000-0000-4000-8000-${suite}00000001`
export const projectId = `00000000-0000-4000-8000-${suite}00000002`
export const teamId = `00000000-0000-4000-8000-${suite}00000003`
export const channelId = `00000000-0000-4000-8000-${suite}00000004`
export const publicChannelId = `00000000-0000-4000-8000-${suite}00000005`
export const dmChannelId = `00000000-0000-4000-8000-${suite}00000006`

export const creatorUserId = `00000000-0000-4000-8000-${suite}00000010`
export const plainMemberUserId = `00000000-0000-4000-8000-${suite}00000011`
export const targetUserId = `00000000-0000-4000-8000-${suite}00000012`
export const outsiderUserId = `00000000-0000-4000-8000-${suite}00000013`
export const orgAdminUserId = `00000000-0000-4000-8000-${suite}00000014`
export const teamAdminUserId = `00000000-0000-4000-8000-${suite}00000015`

export const userIds = [
  creatorUserId,
  plainMemberUserId,
  targetUserId,
  outsiderUserId,
  orgAdminUserId,
  teamAdminUserId,
]

export const dbTest = process.env.DATABASE_URL ? test : test.skip

export const actorFor = (userId: string, role = 'member'): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: [role] },
  tenant: {
    organizationId: parseOrganizationId(orgId),
    projectId: parseProjectId(projectId),
    teamId: parseTeamId(teamId),
  },
  actionContext: {
    requestId: `req-channel-members-${userId}`,
    teamId: parseTeamId(teamId),
  },
})

export const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `chan-members-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Channel member ${index}`,
      email: `chan-members-${suite}-${index}@test.local`,
      id,
    })),
  })
  // Ordinary organisation members throughout, except the one admin: the
  // channel's own membership is what decides for everyone else.
  await prisma.organizationMember.createMany({
    data: userIds.map((userId) => ({
      organizationId: orgId,
      role: userId === orgAdminUserId ? 'admin' : 'member',
      userId,
    })),
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  // A team administrator who is not in either channel. Under the previous rule
  // the team role alone managed every channel in the team.
  await prisma.teamMember.create({ data: { role: 'admin', teamId, userId: teamAdminUserId } })
  await prisma.channel.create({
    data: {
      id: channelId,
      label: `priv-${suite}`,
      organizationId: orgId,
      projectId,
      slug: `priv-${suite}`,
      teamId,
      // `protected`, not `private`: a standard room a person closed is stored
      // `protected` since the visibility change, and the migration moved every
      // existing one. `private` is now reserved for DMs and system surfaces,
      // which the direct message below still carries.
      visibility: 'protected',
    },
  })
  await prisma.channel.create({
    data: {
      id: publicChannelId,
      label: `pub-${suite}`,
      organizationId: orgId,
      projectId,
      slug: `pub-${suite}`,
      teamId,
      visibility: 'public',
    },
  })
  // A direct message between two people, neither of them an administrator.
  await prisma.channel.create({
    data: {
      dmKey: [orgId, teamId, ...[creatorUserId, targetUserId].sort()].join(':'),
      id: dmChannelId,
      label: `dm-${suite}`,
      organizationId: orgId,
      projectId,
      teamId,
      type: 'dm',
      visibility: 'private',
    },
  })
  await prisma.channelMember.createMany({
    data: [
      { channelId, role: 'owner', userId: creatorUserId },
      { channelId, role: 'member', userId: plainMemberUserId },
      { channelId: publicChannelId, role: 'owner', userId: creatorUserId },
      { channelId: dmChannelId, role: 'member', userId: creatorUserId },
      { channelId: dmChannelId, role: 'member', userId: targetUserId },
    ],
  })
}

export const cleanup = async (prisma: PrismaClient) => {
  await prisma.auditLog.deleteMany({ where: { organizationId: orgId } })
  await prisma.channelMember.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.thread.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.channel.deleteMany({ where: { organizationId: orgId } })
  await prisma.projectMember.deleteMany({ where: { projectId } })
  await prisma.teamMember.deleteMany({ where: { teamId } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

export const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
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

export const isChannelMember = async (prisma: PrismaClient, id: string, userId: string) =>
  (await prisma.channelMember.count({ where: { channelId: id, userId } })) > 0

export const manageInput = (id: string, userId: string) => ({ channelId: id, organizationId: orgId, teamId, userId })

