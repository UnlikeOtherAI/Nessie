import { projectOwningTeamId } from '@nessie/db'
import { preparePrivateTicketComputerOwner, consumePrivateTicketOwnerGrant,
  privateTicketOwnerGrantForActor } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema, TICKET_WORK_PURPOSE, TicketWorkKickoffMetadataSchema,
  ticketWorkCodingSessionContext, type RunExecuteJobPayload,
} from '@nessie/schemas'

import { resolveExecutorAvailabilityCandidates } from './executor-availability-resolution.js'
import { bindExecutorCandidateBundleInTransaction } from './executor-binding.js'
import { executorCandidateHandleDigest } from './executor-candidate-handle.js'
import { EXECUTOR_LOCAL_APPS_OPERATION_KEYS } from './executor-conversation-lease.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

/** Ticket provenance grants no machine access. Computers' live assignment and
 * operation grants remain the authority, checked again by the common binder
 * and at command delivery. The owner identity is used only for that machine.
 */
export const resolveTicketMachineWork = async (
  client: PrismaClient | Prisma.TransactionClient, runId: string, workId: string,
) => {
  const [work, run] = await Promise.all([
    client.agentTicketWork.findUnique({
      where: { id: workId },
      select: {
        id: true, policyId: true, agentId: true, organizationId: true, projectId: true,
        status: true, taskId: true, threadId: true, ownerOrigin: true,
        project: { select: { ticketIsolation: { select: { machineId: true } } } },
        trigger: { select: { enabled: true, status: true, agentId: true } },
      },
    }),
    client.run.findUnique({
      where: { id: runId }, select: { agentId: true, threadId: true,
        triggerMessage: { select: { id: true, role: true, deletedAt: true, metadata: true } } },
    }),
  ])
  const message = run?.triggerMessage
  const metadata = message?.metadata as { ticketWorkKickoff?: unknown } | null
  const kickoff = TicketWorkKickoffMetadataSchema.safeParse(metadata?.ticketWorkKickoff)
  if (!work || work.status !== 'active' || !work.trigger?.enabled || work.trigger.status !== 'active'
    || work.trigger.agentId !== work.agentId || run?.agentId !== work.agentId || run.threadId !== work.threadId
    || !message || message.role !== 'system' || message.deletedAt
    || !kickoff.success || kickoff.data.workId !== work.id) return null
  return { ...work, messageId: message.id }
}

export const assertTicketMachineBindingCurrent = async (
  tx: Prisma.TransactionClient,
  binding: { runId: string; ticketWorkId: string | null; executorId: string },
  candidate: { actorUserId: string; agentId: string },
): Promise<{ contextId: string }> => {
  const work = binding.ticketWorkId ? await resolveTicketMachineWork(tx, binding.runId, binding.ticketWorkId) : null
  const executor = await tx.executor.findFirst({
    where: { id: binding.executorId, pairingOwnerUserId: candidate.actorUserId,
      privateAssignments: { some: { principalKind: 'agent', agentId: candidate.agentId } } },
    select: { organizationId: true },
  })
  const isolated = work?.project.ticketIsolation
  if (!work || work.agentId !== candidate.agentId || executor?.organizationId !== work.organizationId
    || isolated && isolated.machineId !== binding.executorId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'The ticket or its Computers access is no longer active.')
  }
  return { contextId: ticketWorkCodingSessionContext(work.policyId ?? work.id, work.taskId) }
}

/** Every available assigned computer is offered. An offline one cannot hold
 * up the run: the agent can use another, or choose its own check-back time.
 */
export const bindTicketExecutors = async (
  prisma: PrismaClient, input: { job: RunExecuteJobPayload; runId: string; workId: string },
): Promise<void> => {
  const actor = input.job.actorContext
  if (input.job.interactive || actor.actor.actorType !== 'agent' || actor.actor.actorId !== input.job.agentId
    || actor.actionContext.effectiveUserId || actor.actionContext.purpose !== TICKET_WORK_PURPOSE
    || actor.actionContext.ticketWorkId !== input.workId) return
  if (input.job.batchMessageIds?.some((id) => id !== input.job.messageId)) return
  const work = await resolveTicketMachineWork(prisma, input.runId, input.workId)
  if (!work || work.agentId !== input.job.agentId || work.organizationId !== actor.tenant.organizationId
    || work.messageId !== input.job.messageId || work.threadId !== input.job.threadId) return
  const isolated = work.project.ticketIsolation
  const machines = await prisma.executor.findMany({
    where: { organizationId: work.organizationId, scopeKind: 'private', removedAt: null,
      ...(isolated ? { id: isolated.machineId } : {}),
      privateAssignments: { some: { principalKind: 'agent', agentId: work.agentId } } },
    select: { id: true, pairingOwnerUserId: true },
  })
  const operationKeys = [...EXECUTOR_LOCAL_APPS_OPERATION_KEYS]
  for (const machine of machines) {
    if (await prisma.executorBinding.count({ where: { runId: input.runId, executorId: machine.id } })) continue
    const organization = await prisma.organization.findUnique({ where: { id: work.organizationId },
      select: { externalOrgId: true } })
    const originalOwner = await preparePrivateTicketComputerOwner(actor, machine.pairingOwnerUserId, work.ownerOrigin)
    if (organization?.externalOrgId && (!originalOwner
      || originalOwner.tenant.teamId !== await projectOwningTeamId(prisma, work.projectId))) continue
    const owner = originalOwner ?? AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: machine.pairingOwnerUserId },
      tenant: { organizationId: work.organizationId,
        teamId: await projectOwningTeamId(prisma, work.projectId) ?? undefined },
      actionContext: { requestId: `ticket-machine:${input.runId}` },
    })
    try {
      const availability = await resolveExecutorAvailabilityCandidates(prisma, owner, {
        agentId: work.agentId, executorId: machine.id, projectId: work.projectId, operationKeys,
      })
      const candidate = availability.candidates.find((entry) =>
        operationKeys.every((key) => entry.operationKeys.includes(key)))
      if (!candidate) continue
      await prisma.$transaction(async (tx) => {
        if (organization?.externalOrgId) {
          const current = await consumePrivateTicketOwnerGrant(tx, privateTicketOwnerGrantForActor(actor), {
            ownerUserId: machine.pairingOwnerUserId, organizationId: work.organizationId, teamId: owner.tenant.teamId!,
          })
          if (current.status !== 'allowed') throw new ExecutorError(
            EXECUTOR_ERROR_CODES.BINDING_FENCED, 'The original computer owner proof is no longer live.')
        }
        await tx.executorAvailabilityCandidate.update({
          where: { handleDigest: executorCandidateHandleDigest(candidate.handle) }, data: { runId: input.runId },
        })
        const bindings = await bindExecutorCandidateBundleInTransaction(tx, {
          actorUserId: machine.pairingOwnerUserId, actorContext: owner,
          codingSessionContextId: ticketWorkCodingSessionContext(work.policyId ?? work.id, work.taskId),
          candidateHandle: candidate.handle, operationKeys,
          runId: input.runId, systemKickoff: { messageId: work.messageId },
        })
        await assertTicketMachineBindingCurrent(tx, {
          runId: input.runId, executorId: machine.id, ticketWorkId: work.id,
        }, { actorUserId: machine.pairingOwnerUserId, agentId: work.agentId })
        await tx.executorBinding.updateMany({
          where: { id: { in: bindings.map((binding) => binding.bindingId) } }, data: { ticketWorkId: work.id },
        })
      })
    } catch (error) {
      if (!(error instanceof ExecutorError)) throw error
    }
  }
}
