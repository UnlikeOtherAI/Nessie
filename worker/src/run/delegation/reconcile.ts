import type { HumanAuthorityAdmission, PgRealtimeTransport } from '@nessie/runtime'
import { delegationAccessDenied, specialistAuthorityUnavailable, type PreparedDelegationAuthority } from './specialist-authority.js'
import type { AgentDelegation, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { cancelAgentDelegations } from '@nessie/team-admin'
import { assertDelegationLineageReadable, delegationLineage, lockDelegationJob } from './records.js'
import {
  InvalidDelegationTargetError, revalidateCompletedDelegationResult,
  revalidateSpecialist, startDelegationRun,
} from './dispatch.js'
import { sweepOrphanedReturns } from './return-recovery.js'
import { returnDelegationResults } from './return.js'
import { delegationBudgetState } from './budget.js'

const dependenciesOf = (record: AgentDelegation): string[] => z.array(z.string().uuid()).parse(record.dependencies)

const reconcileAssignment = async (prisma: PrismaClient, candidate: AgentDelegation,
  humanAuthority?: HumanAuthorityAdmission, realtimeTransport?: PgRealtimeTransport): Promise<void> => {
  let prepared: PreparedDelegationAuthority | undefined
  let unavailable: string | null = null
  const completedTarget = candidate.targetRunId ? await prisma.run.findUnique({
    where: { id: candidate.targetRunId }, select: { status: true },
  }) : null
  if (candidate.status === 'queued' || candidate.status === 'working' || candidate.status === 'awaiting_input') {
    try {
      if (completedTarget?.status === 'completed') {
        await revalidateCompletedDelegationResult(prisma, { ...candidate, status: 'completed' }, { humanAuthority })
      } else prepared = await revalidateSpecialist(prisma, candidate, { humanAuthority })
      await assertDelegationLineageReadable(prisma, candidate, delegationLineage(candidate), { humanAuthority })
      if (!candidate.targetRunId) {
        const dependencies = await prisma.agentDelegation.findMany({
          where: { id: { in: dependenciesOf(candidate) }, status: 'completed' },
        })
        for (const dependency of dependencies) {
          await revalidateSpecialist(prisma, dependency, { humanAuthority })
          await assertDelegationLineageReadable(prisma, candidate, delegationLineage(dependency, true),
            { humanAuthority })
        }
      }
    } catch (error) {
      if (specialistAuthorityUnavailable(error)) return
      if (!delegationAccessDenied(error) && !(error instanceof InvalidDelegationTargetError)) throw error
      unavailable = 'This assignment is no longer authorized. Check the specialist relationship and requester access.'
    }
  }
  await prisma.$transaction(async (tx) => {
    if (prepared) await revalidateSpecialist(tx as PrismaClient, candidate, { prepared })
    // Conditional state under a transaction-scoped root lock is the sweep claim:
    // another instance observes these writes and cannot dispatch a second run.
    await lockDelegationJob(tx, candidate.rootRunId)
    const record = await tx.agentDelegation.findUniqueOrThrow({ where: { id: candidate.id } })
    if (prepared) await revalidateSpecialist(tx as PrismaClient, record, { prepared })
    if (record.deliveredAt) return
    if (['completed', 'failed', 'cancelled'].includes(record.status)) return
    const target = record.targetRunId ? await tx.run.findUnique({
      where: { id: record.targetRunId }, select: { status: true },
    }) : null
    const { reason } = await delegationBudgetState(tx, record.rootRunId, {
      returningResults: target?.status === 'completed',
    })
    const refusal = unavailable ?? reason
    if (refusal) {
      if (reason || record.targetRunId) await cancelAgentDelegations(tx, {
        organizationId: record.organizationId, cancelledByUserId: null,
        runId: reason ? record.rootRunId : record.targetRunId!,
      })
      await tx.agentDelegation.update({ where: { id: record.id }, data: {
        status: 'cancelled', error: refusal, finishedAt: new Date(),
      } })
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
      await startDelegationRun(tx, record, dependencies, prepared)
      return
    }
    const run = await tx.run.findUniqueOrThrow({ where: { id: record.targetRunId }, include: { checkpoint: true } })
    const continuation = await tx.run.findFirst({ where: { continuationOfRunId: run.id }, orderBy: { createdAt: 'desc' } })
    if (continuation) {
      await tx.run.update({ where: { id: continuation.id }, data: {
        delegationInvocationId: record.id, delegationRootRunId: record.rootRunId, delegationDepth: record.depth,
        outcomeJobId: record.outcomeJobId,
        outcomeProfileRevisionId: run.outcomeProfileRevisionId,
        outcomeModelProvider: run.outcomeModelProvider,
        outcomeModel: run.outcomeModel,
        goalBudgetRootRunId: run.goalBudgetRootRunId,
        modelSubscriptionId: run.modelSubscriptionId,
        modelSubscriptionEpoch: run.modelSubscriptionEpoch,
        modelFundingVersion: run.modelFundingVersion,
        modelSubscriptionModel: run.modelSubscriptionModel,
        localInferenceBindingId: run.localInferenceBindingId,
        localInferenceBindingRevision: run.localInferenceBindingRevision,
        localInferenceHostEpoch: run.localInferenceHostEpoch,
        localInferenceHostId: run.localInferenceHostId,
        localInferenceModelDigest: run.localInferenceModelDigest,
        modelContextWindowTokens: run.modelContextWindowTokens,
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
  await returnDelegationResults(prisma, candidate, { humanAuthority, realtimeTransport })
}

/** Bounded durable recovery runs beside mailbox delivery, including after a restart. */
export const sweepAgentDelegations = async (prisma: PrismaClient, limit = 32,
  humanAuthority?: HumanAuthorityAdmission, realtimeTransport?: PgRealtimeTransport): Promise<void> => {
  const candidates = await prisma.agentDelegation.findMany({
    where: { deliveredAt: null }, orderBy: { updatedAt: 'asc' }, take: limit,
  })
  for (const candidate of candidates) {
    try {
      // Rotate before preflight. Even a read outage or an unavailable viewer
      // must give the next page a turn without consuming this result.
      const rotated = await prisma.agentDelegation.updateMany({
        where: { id: candidate.id, deliveredAt: null }, data: { updatedAt: new Date() },
      })
      if (rotated.count) await reconcileAssignment(prisma, candidate, humanAuthority, realtimeTransport)
    } catch (error) {
      console.error('[worker.delegation] assignment reconciliation failed', candidate.id, error)
    }
  }
  await sweepOrphanedReturns(prisma, limit, { humanAuthority, realtimeTransport })
}
