import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { seedLocalOrganizationPrincipals } from './support/local-principals.js'

export type GlobalAgentBootstrapSeed = {
  organizationId: string
  otherUserId: string
  prisma: PrismaClient
  projectId: string
  teamId: string
  userId: string
}

export const seedGlobalAgentBootstrap = async (
  label: string,
): Promise<GlobalAgentBootstrapSeed> => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const otherUserId = randomUUID()

  await prisma.organization.create({
    data: { id: organizationId, name: `${label}-${organizationId}` },
  })
  await prisma.user.createMany({
    data: [
      { id: userId, email: `${userId}@test.local`, displayName: 'Designer user' },
      { id: otherUserId, email: `${otherUserId}@test.local`, displayName: 'Other user' },
    ],
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId, userId, role: 'owner' },
      { organizationId, userId: otherUserId, role: 'member' },
    ],
  })
  await seedLocalOrganizationPrincipals(prisma, organizationId, [userId, otherUserId])
  const project = await prisma.project.create({
    data: { name: `${label} project`, organizationId },
  })
  const team = await prisma.team.create({
    data: { name: `${label} team`, projectId: project.id },
  })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })

  return {
    organizationId,
    otherUserId,
    prisma,
    projectId: project.id,
    teamId: team.id,
    userId,
  }
}

export const teardownGlobalAgentBootstrap = async (
  context: GlobalAgentBootstrapSeed,
): Promise<void> => {
  await context.prisma.organization.deleteMany({ where: { id: context.organizationId } })
  await context.prisma.user.deleteMany({
    where: { id: { in: [context.userId, context.otherUserId] } },
  })
  await context.prisma.$disconnect()
}

export const ordinaryGlobalAgentChannel = async (
  context: GlobalAgentBootstrapSeed,
  label: string,
): Promise<string> => {
  const channel = await context.prisma.channel.create({
    data: {
      label,
      organizationId: context.organizationId,
      projectId: context.projectId,
      slug: `${label}-${randomUUID().slice(0, 8)}`,
      teamId: context.teamId,
      type: 'standard',
      visibility: 'private',
      members: { create: [{ userId: context.userId }] },
    },
    select: { id: true },
  })
  return channel.id
}

export const globalAgentActorContext = (
  context: GlobalAgentBootstrapSeed,
  role: 'owner' | 'member',
): AuthorizedActionContext => ({
  actionContext: { requestId: `bind-${context.organizationId}-${role}` },
  actor: {
    actorId: role === 'owner' ? context.userId : context.otherUserId,
    actorType: 'user',
    roles: [role],
  },
  tenant: {
    organizationId: context.organizationId,
    projectId: context.projectId,
    teamId: context.teamId,
  },
}) as AuthorizedActionContext
