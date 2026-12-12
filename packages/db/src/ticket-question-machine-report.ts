import type { Prisma } from '@prisma/client'
import { EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, ExecutorCapabilityDescriptorSchema, ExecutorLocalMcpReportSchema } from '@nessie/schemas'

import { executorHeartbeatCutoff, executorLocalMcpObservationIsFresh } from './executor-heartbeat.js'
import { projectOwningTeamId } from './team-scope.js'

export const TICKET_QUESTION_REPORT_STALE = Symbol('ticket question report needs a fresh observation')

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
      pairingOwnerUserId: input.ownerUserId,
      pairingTeamId: { in: team.externalTeamId ? [teamId, team.externalTeamId] : [teamId] },
      status: { in: ['online', 'offline'] }, ownerPausedAt: null, removedAt: null,
      privateAssignments: { some: { agentId: input.agentId, principalKind: 'agent', role: 'use', invalidatedAt: null } },
      AND: questionOperations.map(operationKey => ({
        operationGrants: { some: { agentId: input.agentId, operationKey, state: 'allowed' } },
      })),
    },
    select: {
      lastSeenAt: true, localMcp: true, localMcpObservedAt: true, status: true,
      capabilityRevisions: { orderBy: { revision: 'desc' }, take: 1, select: { descriptor: true, reviewStatus: true } },
    },
  })
  const latest = machine?.capabilityRevisions[0]
  if (!machine || latest?.reviewStatus !== 'active') return null
  const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(latest.descriptor)
  if (!descriptor.success || !descriptor.data.codingSessions?.ticketQuestions
    || !questionOperations.every(key => descriptor.data.operationKeys.includes(key))) return null

  const now = new Date()
  if (machine.status !== 'online' || !machine.lastSeenAt || machine.lastSeenAt < executorHeartbeatCutoff(now)
    || machine.lastSeenAt > now
    || !executorLocalMcpObservationIsFresh(machine.localMcpObservedAt?.getTime(), now)) {
    return TICKET_QUESTION_REPORT_STALE
  }
  const report = ExecutorLocalMcpReportSchema.safeParse(machine.localMcp)
  const bridge = report.success && report.data.find(entry => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  // Failed probes can retain sessions and their original observation time through a new heartbeat.
  if (!bridge || !bridge.available || !bridge.codingSessions
    || !executorLocalMcpObservationIsFresh(Date.parse(bridge.observedAt), now)) {
    return TICKET_QUESTION_REPORT_STALE
  }
  return machine.localMcp
}
