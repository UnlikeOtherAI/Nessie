import type { AgentDelegation, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { assertDelegationLineageReadable, delegationLineage, lockDelegationJob } from './records.js'
import { InvalidDelegationTargetError, revalidateSpecialist, startDelegationRun } from './dispatch.js'
import { returnDelegationResults } from './return.js'
import { delegationBudgetState } from './budget.js'

const dependenciesOf = (record: AgentDelegation): string[] => z.array(z.string().uuid()).parse(record.dependencies)

const reconcileAssignment = async (prisma: PrismaClient, candidate: AgentDelegation): Promise<void> => {
  let unavailable: string | null = null
  if (candidate.status === 'queued' || candidate.status === 'working' || candidate.status === 'awaiting_input') {
    try {
      await revalidateSpecialist(prisma, candidate)
      await assertDelegationLineageReadable(prisma, candidate, delegationLineage(candidate))
      if (!candidate.targetRunId) {
        const dependencies = await prisma.agentDelegation.findMany({
          where: { id: { in: dependenciesOf(candidate) }, status: 'completed' },
        })
        for (const dependency of dependencies) {
          await revalidateSpecialist(prisma, dependency)
          await assertDelegationLineageReadable(prisma, candidate, delegationLineage(dependency, true))
        }
      }
    } catch {
      unavailable = 'This assignment is no longer authorized. Check the specialist relationship and requester access.'
    }
  }
  await prisma.$transaction(async (tx) => {
    // Conditional state under a transaction-scoped root lock is the sweep claim:
    // another instance observes these writes and cannot dispatch a second run.
    await lockDelegationJob(tx, candidate.rootRunId)
    const record = await tx.agentDelegation.findUniqueOrThrow({ where: { id: candidate.id } })
    if (record.deliveredAt) return
    // Rotate inspected rows; long-running jobs must not starve newly queued jobs.
    await tx.agentDelegation.update({ where: { id: record.id }, data: { updatedAt: new Date() } })
    if (['completed', 'failed', 'cancelled'].includes(record.status)) return
    const { reason } = await delegationBudgetState(tx, record.rootRunId)
    const refusal = unavailable ?? reason
    if (refusal) {
      await tx.agentDelegation.update({ where: { id: record.id }, data: {
        status: 'cancelled', error: refusal, finishedAt: new Date(),
      } })
      await tx.run.updateMany({
        where: { delegationInvocationId: record.id, status: { in: ['pending', 'running', 'waiting_input', 'waiting_approval'] } },
        data: { cancelRequestedAt: new Date() },
      })
      await tx.run.updateMany({ where: { delegationInvocationId: record.id, status: 'pending' }, data: { status: 'cancelled', finishedAt: new Date() } })
      return
    }
    if (!record.targetRunId) {
      const dependencyIds = dependenciesOf(record)
      const dependencies = await tx.agentDelegation.findMany({
        where: { id: { in: dependencyIds }, rootRunId: record.rootRunId },
      })
      if (dependencies.length !== dependencyIds.length
        || dependencies.some((item) => ['failed', 'cancelled'].includes(item.status))) {
        await tx.agentDelegation.update({ where: { id: record.id }, data: {
          status: 'failed', error: 'A required assignment did not complete; revise this dependency.', finishedAt: new Date(),
        } })
        return
      }
      if (dependencies.some((item) => item.status !== 'completed')) return
      await startDelegationRun(tx, record, dependencies)
      return
    }
    const run = await tx.run.findUniqueOrThrow({ where: { id: record.targetRunId }, include: { checkpoint: true } })
    const continuation = await tx.run.findFirst({ where: { continuationOfRunId: run.id }, orderBy: { createdAt: 'desc' } })
    if (continuation) {
      await tx.run.update({ where: { id: continuation.id }, data: {
        delegationInvocationId: record.id, delegationRootRunId: record.rootRunId, delegationDepth: record.depth,
      } })
      await tx.agentDelegation.update({ where: { id: record.id }, data: { targetRunId: continuation.id, status: 'working' } })
      return
    }
    if (run.status === 'waiting_input' || run.status === 'waiting_approval'
      || run.status !== 'cancelled' && run.status !== 'failed' && run.checkpoint && !run.checkpoint.consumedByRunId) {
      await tx.agentDelegation.update({ where: { id: record.id }, data: { status: 'awaiting_input' } })
      return
    }
    if (run.status === 'pending' || run.status === 'running') return
    if (await tx.agentDelegation.count({ where: { parentRunId: run.id, deliveredAt: null } })) return
    await tx.agentDelegation.update({ where: { id: record.id }, data: {
      status: run.status === 'completed' ? 'completed' : run.status === 'cancelled' ? 'cancelled' : 'failed',
      ...(run.status !== 'completed' ? { error: 'The specialist run stopped without a completed result. Open its run for details.' } : {}),
      finishedAt: new Date(),
    } })
  }, { timeout: 30_000 }).catch(async (error: unknown) => {
    if (!(error instanceof InvalidDelegationTargetError)) throw error
    await prisma.agentDelegation.updateMany({ where: { id: candidate.id, status: 'queued' }, data: {
      status: 'failed', error: error.message, finishedAt: new Date(),
    } })
  })
  await returnDelegationResults(prisma, candidate)
}

/** Bounded durable recovery runs beside mailbox delivery, including after a restart. */
export const sweepAgentDelegations = async (prisma: PrismaClient, limit = 32): Promise<void> => {
  const candidates = await prisma.agentDelegation.findMany({
    where: { deliveredAt: null }, orderBy: { updatedAt: 'asc' }, take: limit,
  })
  for (const candidate of candidates) {
    try {
      await reconcileAssignment(prisma, candidate)
    } catch (error) {
      console.error('[worker.delegation] assignment reconciliation failed', candidate.id, error)
    }
  }
}
