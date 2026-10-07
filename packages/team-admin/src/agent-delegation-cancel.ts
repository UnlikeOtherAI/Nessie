import type { Prisma } from '@prisma/client'
import { updateApprovalCardsStatus } from './approval-card.js'

export const ACTIVE_DELEGATION_STATUSES = ['queued', 'working', 'awaiting_input']

/** Called inside the caller's transaction after its resource authority check. */
export const cancelAgentDelegations = async (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string
    cancelledByUserId: string | null
    runId?: string
    goalBudgetRootRunId?: string
    relationshipId?: string
    agentId?: string
  },
): Promise<{ cancelled: number; runIds: string[] }> => {
  if (!input.runId && !input.goalBudgetRootRunId && !input.relationshipId && !input.agentId) {
    return { cancelled: 0, runIds: [] }
  }
  const run = input.runId ? await tx.run.findFirst({
    where: { id: input.runId, agent: { organizationId: input.organizationId } },
    select: { id: true, delegationInvocationId: true, delegationRootRunId: true },
  }) : null
  if (input.runId && !run) return { cancelled: 0, runIds: [] }
  const initial = await tx.agentDelegation.findMany({
    where: {
      organizationId: input.organizationId,
      ...(input.goalBudgetRootRunId ? { parentRun: { goalBudgetRootRunId: input.goalBudgetRootRunId } } : {}),
      ...(input.relationshipId ? { relationshipId: input.relationshipId } : {}),
      ...(input.agentId ? { OR: [{ coordinatorAgentId: input.agentId }, { targetAgentId: input.agentId }] } : {}),
      ...(run ? run.delegationInvocationId
        ? { id: run.delegationInvocationId }
        : { rootRunId: run.delegationRootRunId ?? run.id } : {}),
    },
    select: { id: true, rootRunId: true },
  })
  const roots = [...new Set(initial.map((row) => row.rootRunId))].sort()
  if (roots.length === 0) return { cancelled: 0, runIds: [] }
  for (const root of roots) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-delegation:${root}`}, 0))`
  }
  const all = await tx.agentDelegation.findMany({
    where: { organizationId: input.organizationId, rootRunId: { in: roots } },
    include: { invocationRuns: { select: { id: true } } },
  })
  const ids = new Set(initial.map((row) => row.id))
  const runIds = new Set<string>()
  let changed = true
  while (changed) {
    const previousSize = ids.size + runIds.size
    for (const assignment of all) {
      if (!ids.has(assignment.id) && runIds.has(assignment.parentRunId)) ids.add(assignment.id)
      if (!ids.has(assignment.id)) continue
      for (const child of assignment.invocationRuns) runIds.add(child.id)
      if (assignment.targetRunId) runIds.add(assignment.targetRunId)
    }
    changed = ids.size + runIds.size > previousSize
  }
  // Cancelling a completed coordinator still stops its waiting job and any
  // continuation already admitted between result delivery and this request.
  if (run && !run.delegationInvocationId) {
    const coordinators = await tx.run.findMany({
      where: {
        OR: [{ id: roots[0] }, { delegationRootRunId: roots[0] }], agent: { organizationId: input.organizationId },
      },
      select: { id: true },
    })
    coordinators.forEach((row) => runIds.add(row.id))
  }
  const now = new Date()
  const cancelled = await tx.agentDelegation.updateMany({
    where: { id: { in: [...ids] }, status: { in: ACTIVE_DELEGATION_STATUSES } },
    data: { status: 'cancelled', finishedAt: now, error: 'The delegation was cancelled or its authorization was revoked.' },
  })
  const pending = await tx.run.findMany({
    where: { id: { in: [...runIds] }, status: { in: ['pending', 'waiting_approval', 'waiting_input'] } },
    select: { id: true },
  })
  const pendingIds = pending.map((row) => row.id)
  await tx.run.updateMany({
    where: { id: { in: pendingIds }, status: { in: ['pending', 'waiting_approval', 'waiting_input'] } },
    data: { status: 'cancelled', finishedAt: now, cancelRequestedAt: now, cancelRequestedByUserId: input.cancelledByUserId },
  })
  await tx.run.updateMany({
    where: { id: { in: [...runIds] }, status: 'running' },
    data: { cancelRequestedAt: now, cancelRequestedByUserId: input.cancelledByUserId },
  })
  // A finished root also needs the stop flag: the fan-in sweep must not wake it.
  if (run && !run.delegationInvocationId) await tx.run.updateMany({
    where: { id: { in: roots } },
    data: { cancelRequestedAt: now, cancelRequestedByUserId: input.cancelledByUserId },
  })
  await tx.task.updateMany({ where: { runId: { in: pendingIds } }, data: { status: 'cancelled' } })
  await tx.agentCard.updateMany({ where: { waitRunId: { in: pendingIds }, status: 'open' }, data: { status: 'cancelled' } })
  const approvals = await tx.approvalRequest.findMany({
    where: { runId: { in: pendingIds }, status: 'pending', action: 'tool.invoke' }, select: { id: true },
  })
  for (const approval of approvals) {
    await tx.approvalRequest.updateMany({ where: { id: approval.id, status: 'pending' }, data: { status: 'expired' } })
    await updateApprovalCardsStatus(tx, { approvalId: approval.id, status: 'cancelled' })
  }
  return { cancelled: cancelled.count, runIds: [...runIds] }
}
