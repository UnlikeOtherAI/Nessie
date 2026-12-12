import type { PrepareCheckpointEvidence, VerifyCheckpointEvidence } from './run-checkpoint-claim.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { OutcomeJobError, requireOutcomeJob } from './outcome-job-authority.js'

export type OutcomeJobAccessBlockInput = {
  agentId: string
  runId: string
  delegationId?: string
  operationKey: string
  operation: string
  resourceKind: 'connector_tool' | 'executor' | 'browser'
  resourceId: string
  toolId?: string
  grantOperationKey?: string
  setupHref?: string
  completedEffects?: string[]
}

export const recordOutcomeJobAccessBlock = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  input: OutcomeJobAccessBlockInput,
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (!z.enum(['connector_tool', 'executor', 'browser']).safeParse(input.resourceKind).success
    || !z.string().uuid().safeParse(input.resourceId).success
    || (input.toolId && !z.string().uuid().safeParse(input.toolId).success)
    || (input.resourceKind === 'connector_tool' && !input.toolId)
    || (input.resourceKind === 'executor' && !input.grantOperationKey)
    || (input.resourceKind === 'browser' && (input.toolId || input.grantOperationKey))) {
    throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DESCRIPTOR_INVALID', 'Access target is invalid.', 400)
  }
  return prisma.$transaction(async (tx) => {
    await requireOutcomeJob(tx, context, job.id)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
    if ((current.currentSetupRevisionId && !current.approvedSetupRevisionId)
      || !['planning', 'working', 'needs_access'].includes(current.status)) {
      throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not active.', 409)
    }
    const run = await tx.run.findFirst({
      where: { id: input.runId, outcomeJobId: job.id, agentId: input.agentId },
      select: { id: true },
    })
    if (!run) throw new OutcomeJobError('OUTCOME_JOB_RUN_INVALID', 'The blocked run does not belong to this job.', 400)
    if (input.delegationId) {
      const delegation = await tx.agentDelegation.findFirst({
        where: { id: input.delegationId, outcomeJobId: job.id, targetAgentId: input.agentId },
        select: { id: true },
      })
      if (!delegation) throw new OutcomeJobError('OUTCOME_JOB_RUN_INVALID', 'The assignment does not match this job.', 400)
    }
    const resourceRef = [input.resourceKind, input.resourceId, input.toolId ?? '',
      input.grantOperationKey ?? ''].join(':')
    const setupHref = input.resourceKind === 'connector_tool' ? '/admin/apps'
      : input.resourceKind === 'executor' ? `/admin/computers/${input.resourceId}`
        : `/threads?threadId=${job.originThreadId}`
    const existing = await tx.outcomeJobAccessBlock.findUnique({
      where: { outcomeJobId_operationKey: { outcomeJobId: job.id, operationKey: input.operationKey } },
    })
    if (existing) {
      if (existing.runId !== input.runId || existing.agentId !== input.agentId
        || existing.resourceRef !== resourceRef) {
        throw new OutcomeJobError('OUTCOME_JOB_ACCESS_CONFLICT', 'The operation key already names another access request.', 409)
      }
      return existing
    }
    const block = await tx.outcomeJobAccessBlock.create({
      data: {
        outcomeJobId: job.id, organizationId: job.organizationId,
        agentId: input.agentId, runId: input.runId, delegationId: input.delegationId ?? null,
        operationKey: input.operationKey, operation: input.operation,
        resourceKind: input.resourceKind, resourceId: input.resourceId,
        toolId: input.toolId ?? null, resourceRef, setupHref,
        grantOperationKey: input.grantOperationKey ?? null,
        completedEffects: input.completedEffects ?? [],
      },
    })
    await tx.outcomeJob.updateMany({
      where: { id: job.id, status: { in: ['planning', 'working'] } }, data: { status: 'needs_access' },
    })
    return block
  }, { timeout: 30000 })
}

/** Exact verifier and existing run-resume core execute in this same claim. */
export const claimOutcomeJobAccessContinuation = async <T>(
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  blockId: string,
  callbacks: {
    prepareEvidence?: PrepareCheckpointEvidence
    verify: (tx: Prisma.TransactionClient, block: {
      agentId: string
      resourceKind: string
      resourceId: string
      toolId: string | null
      grantOperationKey: string | null
      operation: string
      runId: string | null
    }) => Promise<boolean>
    resume: (tx: Prisma.TransactionClient, block: {
      id: string
      runId: string | null
      operationKey: string
      operation: string
      resourceRef: string
      completedEffects: Prisma.JsonValue
      resourceKind: string
      resourceId: string
    }, evidence?: VerifyCheckpointEvidence) => Promise<T>
  },
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (!['working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not active.', 409)
  }
  const source = callbacks.prepareEvidence && await prisma.outcomeJobAccessBlock.findFirst({
    where: { id: blockId, outcomeJobId: job.id, status: 'waiting' }, select: { runId: true },
  })
  const evidence = source?.runId && callbacks.prepareEvidence
    ? await callbacks.prepareEvidence(source.runId, context) : undefined
  return prisma.$transaction(async (tx) => {
    await requireOutcomeJob(tx, context, job.id)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
    if (!['working', 'needs_access'].includes(current.status)) {
      throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not active.', 409)
    }
    const block = await tx.outcomeJobAccessBlock.findFirst({
      where: { id: blockId, outcomeJobId: job.id, status: 'waiting' },
    })
    if (!block || !block.runId) {
      throw new OutcomeJobError('OUTCOME_JOB_ACCESS_NOT_WAITING', 'Access wait is already resolved.', 409)
    }
    if (!(await callbacks.verify(tx, block))) {
      throw new OutcomeJobError('OUTCOME_JOB_ACCESS_STILL_MISSING', 'Required access has not been granted.', 409)
    }
    const claimed = await tx.outcomeJobAccessBlock.updateMany({
      where: { id: block.id, status: 'waiting', claimedAt: null },
      data: { status: 'resuming', claimedAt: new Date() },
    })
    if (claimed.count !== 1) {
      throw new OutcomeJobError('OUTCOME_JOB_ACCESS_NOT_WAITING', 'Access wait is already claimed.', 409)
    }
    const resumed = await callbacks.resume(tx, block, source?.runId === block.runId ? evidence : undefined)
    await tx.outcomeJobAccessBlock.update({
      where: { id: block.id }, data: { status: 'resolved', resolvedAt: new Date() },
    })
    const remaining = await tx.outcomeJobAccessBlock.count({
      where: { outcomeJobId: job.id, status: 'waiting' },
    })
    if (remaining === 0) await tx.outcomeJob.updateMany({
      where: { id: job.id, status: 'needs_access' },
      data: { status: current.approvedSetupRevisionId ? 'working' : 'planning' },
    })
    return resumed
  })
}
