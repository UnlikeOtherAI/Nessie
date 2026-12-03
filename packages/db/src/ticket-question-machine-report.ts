import type { Prisma } from '@prisma/client'
import { ExecutorCapabilityDescriptorSchema } from '@nessie/schemas'

import { projectOwningTeamId } from './team-scope.js'

const questionOperations = ['mcp.tools', 'mcp.call'] as const

/** Filter heartbeat notifications against the current machine configuration and grants. */
export const readGrantedTicketQuestionReport = async (
  tx: Prisma.TransactionClient,
  input: { machineId: string; agentId: string; ownerUserId: string; organizationId: string; taskId: string },
): Promise<unknown> => {
  const task = await tx.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: { projectId: true, teamId: true },
  })
  const teamId = task?.projectId ? await projectOwningTeamId(tx, task.projectId) : task?.teamId
  if (!teamId) return null
  const team = await tx.team.findFirst({
    where: { id: teamId, systemManaged: false, project: { organizationId: input.organizationId } },
    select: { externalTeamId: true },
  })
  if (!team) return null
  const machine = await tx.executor.findFirst({
    where: {
      id: input.machineId, organizationId: input.organizationId, scopeKind: 'private',
      pairingOwnerUserId: input.ownerUserId, pairingTeamId: { in: team.externalTeamId ? [teamId, team.externalTeamId] : [teamId] },
      status: 'online', ownerPausedAt: null, removedAt: null,
      privateAssignments: { some: { agentId: input.agentId, principalKind: 'agent', role: 'use', invalidatedAt: null } },
      AND: questionOperations.map(operationKey => ({
        operationGrants: { some: { agentId: input.agentId, operationKey, state: 'allowed' } },
      })),
    },
    select: {
      localMcp: true,
      capabilityRevisions: { orderBy: { revision: 'desc' }, take: 1, select: { descriptor: true, reviewStatus: true } },
    },
  })
  const latest = machine?.capabilityRevisions[0]
  if (latest?.reviewStatus !== 'active') return null
  const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(latest.descriptor)
  return descriptor.success && descriptor.data.codingSessions?.ticketQuestions
    && questionOperations.every(key => descriptor.data.operationKeys.includes(key))
    ? machine?.localMcp : null
}
