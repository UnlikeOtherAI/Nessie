import type { PrismaClient } from '@prisma/client'
import { revalidateSpecialist } from './dispatch.js'
import { assertDelegationLineageReadable, delegationLineage, lockDelegationJob } from './records.js'
import { assertDelegationBudget } from './budget.js'

/** Approval/checkpoint continuations stay in the same job without inheriting interactive authority. */
export const admitDelegationRun = async (prisma: PrismaClient, runId: string): Promise<boolean> => {
  let run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
  if (!run.delegationRootRunId && run.continuationOfRunId) {
    const parent = await prisma.run.findUnique({ where: { id: run.continuationOfRunId } })
    if (parent?.delegationRootRunId) run = await prisma.$transaction(async (tx) => {
      await lockDelegationJob(tx, parent.delegationRootRunId!)
      const inherited = await tx.run.update({ where: { id: runId }, data: {
        delegationRootRunId: parent.delegationRootRunId, delegationInvocationId: parent.delegationInvocationId,
        delegationDepth: parent.delegationDepth,
      } })
      if (parent.delegationInvocationId) await tx.agentDelegation.update({ where: { id: parent.delegationInvocationId }, data: {
        targetRunId: runId, status: 'working',
      } })
      return inherited
    })
  }
  if (!run.delegationRootRunId) return true
  try {
    await assertDelegationBudget(prisma, runId)
    if (run.delegationInvocationId) {
      const record = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: run.delegationInvocationId } })
      if (record.status === 'cancelled' || record.targetRunId !== runId || record.targetAgentId !== run.agentId) {
        throw new Error('This assignment was cancelled or superseded.')
      }
      await revalidateSpecialist(prisma, record)
      await assertDelegationLineageReadable(prisma, record, delegationLineage(record))
    }
    return true
  } catch {
    await prisma.run.updateMany({ where: { id: runId, status: { in: ['pending', 'running'] } }, data: {
      status: 'cancelled', cancelRequestedAt: new Date(), finishedAt: new Date(),
    } })
    if (run.delegationInvocationId) await prisma.agentDelegation.updateMany({ where: { id: run.delegationInvocationId }, data: {
      status: 'cancelled', error: 'The assignment is unavailable or no longer authorized.', finishedAt: new Date(),
    } })
    return false
  }
}
