import { channelInTeamWhere, projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { isAdminActor, readRepositorySource, type AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'

export const repositoryFeedbackTriggerWhere = (actor: AuthorizedActionContext, projectId?: string):
Prisma.AgentTriggerWhereInput => {
  const { organizationId } = actor.tenant
  const teamId = selectedTeamIdOf(actor.tenant)
  return {
    type: 'webhook', managedSourceKey: { startsWith: 'repository:' },
    ...(projectId ? { scopeProjectId: projectId,
      AND: [{ config: { path: ['repositorySource', 'projectId'], equals: projectId } }] } : {}),
    config: { path: ['repositorySource', 'teamId'], equals: teamId },
    agent: { organizationId, visibility: 'team' },
    targetChannel: { organizationId, deletedAt: null, ...(projectId ? { projectId } : {}),
      AND: [channelInTeamWhere(teamId, teamViewerOf(actor))],
      project: { organizationId, deletedAt: null, channelRoot: false,
        AND: [projectInTeamWhere(teamId, teamViewerOf(actor))],
        ...(isAdminActor(actor) ? {} : { members: { some: { userId: actor.actor.actorId } } }) } },
  }
}

export async function readRepositoryFeedbackTrigger(prisma: PrismaClient, actor: AuthorizedActionContext, id: string) {
  const initial = await prisma.agentTrigger.findFirst({ where: { id, ...repositoryFeedbackTriggerWhere(actor) },
    select: { scopeProjectId: true } })
  if (!initial?.scopeProjectId) return null
  const where = { id, ...repositoryFeedbackTriggerWhere(actor, initial.scopeProjectId) }
  const trigger = await prisma.agentTrigger.findFirst({ where })
  const source = readRepositorySource(trigger?.config)
  return trigger && source?.projectId === initial.scopeProjectId ? { trigger, source, where } : null
}

export const repositoryFeedbackEvent = z.object({ kind: z.literal('repositoryFeedback'),
  triggerId: z.string().uuid(), projectId: z.string().uuid(), teamId: z.string().uuid(),
  number: z.number().int().positive().optional(),
  status: z.enum(['observed', 'partial', 'unverified', 'waiting', 'sent', 'superseded', 'unmatched']).optional() })
