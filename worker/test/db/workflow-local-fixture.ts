import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { parseOrganizationId, parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

export type WorkflowLocalSeed = {
  channelId: string
  installationId: string
  organizationId: string
  projectId: string
  teamId: string
  userId: string
}

export const workflowLocalActor = (
  seed: WorkflowLocalSeed,
  starter?: { startedByActorId: string; startedByActorType: string },
): AuthorizedActionContext => ({
  actionContext: { purpose: 'test', requestId: randomUUID() },
  actor: { actorId: starter?.startedByActorId ?? seed.userId,
    actorType: starter?.startedByActorType === 'service' ? 'service' : 'user', roles: ['owner'] },
  tenant: { organizationId: parseOrganizationId(seed.organizationId),
    projectId: parseProjectId(seed.projectId), teamId: parseTeamId(seed.teamId) },
})

export const prepareWorkflowLocalActor = (prisma: PrismaClient, seed: WorkflowLocalSeed) =>
  prepareLocalFixtureActor(prisma, workflowLocalActor(seed))

export const seedWorkflowInstallation = async (
  prisma: PrismaClient,
  input: { resolvedBindings?: Record<string, unknown> } = {},
): Promise<WorkflowLocalSeed> => {
  const org = await prisma.organization.create({ data: { name: `workflow ${randomUUID()}` } })
  const user = await prisma.user.create({ data: {
    displayName: 'Workflow Owner', email: `wf-${randomUUID()}@example.com`,
  } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const channel = await prisma.channel.create({ data: { label: 'ops', slug: `ops-${randomUUID()}`,
    organizationId: org.id, projectId: project.id, teamId: team.id } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: user.id, role: 'owner' } })
  const template = await prisma.workflowTemplate.create({ data: { createdByActorId: user.id,
    createdByActorType: 'user', graphJson: { steps: [] }, name: `wf ${randomUUID()}`, organizationId: org.id } })
  const installation = await prisma.workflowInstallation.create({ data: { channelId: channel.id,
    createdByActorId: user.id, createdByActorType: 'user', organizationId: org.id, projectId: project.id,
    teamId: team.id, resolvedBindings: (input.resolvedBindings ?? {}) as Prisma.InputJsonValue,
    status: 'active', workflowTemplateId: template.id, workflowTemplateVersion: 1 } })
  return { channelId: channel.id, installationId: installation.id, organizationId: org.id,
    projectId: project.id, teamId: team.id, userId: user.id }
}

export const seedWorkflowRun = (
  prisma: PrismaClient,
  seed: WorkflowLocalSeed,
  input: { actorType?: 'service' | 'user'; graph: Record<string, unknown>; workflowInput?: Record<string, unknown> },
) => {
  const starter = { startedByActorId: input.actorType === 'service' ? seed.installationId : seed.userId,
    startedByActorType: input.actorType ?? 'user' }
  const origin = workflowLocalActor(seed, starter)
  return prisma.workflowRun.create({ data: { ...starter, graphSnapshot: input.graph as Prisma.InputJsonValue,
    input: (input.workflowInput ?? {}) as Prisma.InputJsonValue, installationId: seed.installationId,
    organizationId: seed.organizationId, executionActorContext: origin as unknown as Prisma.InputJsonValue,
    admissionActorContext: origin as unknown as Prisma.InputJsonValue } })
}
