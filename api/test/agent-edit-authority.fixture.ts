import { PrismaClient } from '@prisma/client'
import { createAgentRecord } from '@nessie/team-admin'

/** Seed-scoped database lifecycle and agent shapes for edit-authority regressions. */
export const suite = 'e17a'
export const orgId = `00000000-0000-4000-8000-${suite}00000001`
export const projectId = `00000000-0000-4000-8000-${suite}00000002`
export const teamId = `00000000-0000-4000-8000-${suite}00000003`
export const publicChannelId = `00000000-0000-4000-8000-${suite}00000004`
export const privateChannelId = `00000000-0000-4000-8000-${suite}00000005`

export const stewardUserId = `00000000-0000-4000-8000-${suite}00000010`
export const otherMemberUserId = `00000000-0000-4000-8000-${suite}00000011`
export const orgOwnerUserId = `00000000-0000-4000-8000-${suite}00000012`
export const outsiderUserId = `00000000-0000-4000-8000-${suite}00000013`
export const departedUserId = `00000000-0000-4000-8000-${suite}00000014`

export const userIds = [
  stewardUserId,
  otherMemberUserId,
  orgOwnerUserId,
  outsiderUserId,
  departedUserId,
]

export const actor = (userId: string) => ({ organizationId: orgId, userId })
/** The same person standing in the team, as a write that names its team takes them. */
export const actorInTeam = (userId: string) => ({ ...actor(userId), teamId })

export const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `edit-authority-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Edit authority ${index}`,
      email: `edit-authority-${suite}-${index}@test.local`,
      id,
    })),
  })
  await prisma.organizationPrincipal.createMany({
    data: userIds.map((userId) => ({ organizationId: orgId, userId })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, role: 'member', userId: stewardUserId },
      { organizationId: orgId, role: 'member', userId: otherMemberUserId },
      { organizationId: orgId, role: 'owner', userId: orgOwnerUserId },
      // Retained but deactivated: the composite FK is satisfied, the predicate
      // must still refuse.
      {
        deactivatedAt: new Date('2026-01-01T00:00:00.000Z'),
        organizationId: orgId,
        role: 'member',
        userId: departedUserId,
      },
      // `outsiderUserId` deliberately has NO membership row at all.
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  await prisma.channel.createMany({
    data: [
      {
        id: publicChannelId,
        label: `pub-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `pub-${suite}`,
        teamId,
        visibility: 'public',
      },
      {
        id: privateChannelId,
        label: `priv-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `priv-${suite}`,
        teamId,
        visibility: 'private',
      },
    ],
  })
}

export const cleanup = async (prisma: PrismaClient) => {
  await prisma.scopedSetting.deleteMany({ where: { organizationId: orgId } })
  await prisma.localInferencePolicyVersion.deleteMany({ where: { organizationId: orgId } })
  await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: orgId } })
  await prisma.localInferenceHost.deleteMany({ where: { organizationId: orgId } })
  await prisma.agent.deleteMany({ where: { organizationId: orgId } })
  await prisma.modelSubscription.deleteMany({ where: { organizationId: orgId } })
  await prisma.channel.deleteMany({ where: { id: { in: [publicChannelId, privateChannelId] } } })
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

export const createPrivateAgent = (prisma: PrismaClient) =>
  createAgentRecord(prisma, {
    name: `private-${suite}`,
    organizationId: orgId,
    ownerUserId: stewardUserId,
    role: 'assistant',
    teamId,
    visibility: 'private',
  })

export const createPersonOwnedAgent = (prisma: PrismaClient) =>
  createAgentRecord(prisma, {
    name: `person-owned-${suite}`,
    organizationId: orgId,
    ownerUserId: stewardUserId,
    projectId,
    role: 'assistant',
    teamId,
  })

/** No `ownerUserId`: the pre-stewardship shape, now read as "team-owned". */
export const createTeamOwnedAgent = async (prisma: PrismaClient, channelId: string) => {
  const agent = await createAgentRecord(prisma, {
    name: `team-owned-${suite}`,
    organizationId: orgId,
    projectId,
    role: 'assistant',
    teamId,
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId } })
  return agent
}

export const rowFor = (prisma: PrismaClient, agentId: string) =>
  prisma.agent.findUniqueOrThrow({
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      systemManaged: true,
      todosEnabled: true,
      visibility: true,
    },
    where: { id: agentId },
  })

