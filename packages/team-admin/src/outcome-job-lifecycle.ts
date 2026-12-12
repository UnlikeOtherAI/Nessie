import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { parseOutcomeJobArtifacts, serializeOutcomeJobArtifacts } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { updateApprovalCardsStatus } from './approval-card.js'
import { OutcomeJobError, requireOutcomeJob } from './outcome-job-authority.js'

/** Completion is a lead judgement; a concise chat answer needs no file row. */
export const finishOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.goalMetadata) throw new OutcomeJobError('GOAL_CRITERIA_REQUIRED',
    'Complete this goal through its criterion evidence controls.', 409)
  if (job.status === 'completed') return job
  if ((job.currentSetupRevisionId && !job.approvedSetupRevisionId)
    || !['planning', 'working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not ready to finish.', 409)
  }
  return prisma.$transaction(async (tx) => {
    await requireOutcomeJob(tx, context, job.id)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal:outcome_job:${job.id}`}, 0))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
    if (current.goalMetadata) throw new OutcomeJobError('GOAL_CRITERIA_REQUIRED',
      'Goal completion requires criterion evidence.', 409)
    if ((current.currentSetupRevisionId && !current.approvedSetupRevisionId)
      || !['planning', 'working', 'needs_access'].includes(current.status)) {
      throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not ready to finish.', 409)
    }
    const closed = await tx.outcomeJob.updateMany({
      where: { id: job.id, status: { in: ['planning', 'working', 'needs_access'] } },
      data: { status: 'completed', completedAt: new Date() },
    })
    if (closed.count !== 1) throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
    const obsolete = await tx.outcomeJobAccessBlock.findMany({
      where: { outcomeJobId: job.id, status: { in: ['waiting', 'ready', 'resuming'] }, runId: { not: null } },
      select: { runId: true },
    })
    const obsoleteRunIds = obsolete.flatMap((block) => block.runId ? [block.runId] : [])
    const now = new Date()
    await tx.run.updateMany({ where: { id: { in: obsoleteRunIds }, status: 'waiting_input' },
      data: { status: 'cancelled', finishedAt: now, cancelRequestedAt: now,
        cancelRequestedByUserId: job.requesterUserId } })
    await tx.task.updateMany({ where: { runId: { in: obsoleteRunIds }, status: { not: 'cancelled' } },
      data: { status: 'cancelled' } })
    await tx.agentDelegation.updateMany({ where: { targetRunId: { in: obsoleteRunIds },
      status: 'awaiting_input' }, data: { status: 'cancelled', finishedAt: now,
      error: 'The completed job no longer needs this access.' } })
    await tx.outcomeJobAccessBlock.updateMany({
      where: { outcomeJobId: job.id, status: { in: ['waiting', 'ready', 'resuming'] } },
      data: { status: 'cancelled' },
    })
    return tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
  })
}

/** Stop every attached root, continuation and branch while leaving shared agents intact. */
export const stopOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.status === 'stopped' && !job.goalMetadata) return job
  if (job.status === 'completed') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'Completed work cannot be stopped.', 409)
  }
  return prisma.$transaction(async (tx) => {
    await requireOutcomeJob(tx, context, job.id)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`goal:outcome_job:${job.id}`}, 0))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
    if (current.status === 'completed') {
      throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'Completed work cannot be stopped.', 409)
    }
    if (current.status === 'stopped' && !current.goalMetadata) return current
    const now = new Date()
    await tx.outcomeJob.update({ where: { id: job.id }, data: { status: 'stopped', stoppedAt: now } })
    await tx.agentDelegation.updateMany({
      where: { outcomeJobId: job.id, status: { in: ['queued', 'working', 'awaiting_input'] } },
      data: { status: 'cancelled', finishedAt: now, error: 'The job was stopped.' },
    })
    const pending = await tx.run.findMany({
      where: { outcomeJobId: job.id, status: { in: ['pending', 'waiting_approval', 'waiting_input'] } },
      select: { id: true },
    })
    const pendingIds = pending.map((run) => run.id)
    await tx.run.updateMany({
      where: { id: { in: pendingIds } },
      data: { status: 'cancelled', finishedAt: now, cancelRequestedAt: now,
        cancelRequestedByUserId: job.requesterUserId },
    })
    await tx.run.updateMany({
      where: { outcomeJobId: job.id, status: 'running' },
      data: { cancelRequestedAt: now, cancelRequestedByUserId: job.requesterUserId },
    })
    await tx.task.updateMany({ where: { runId: { in: pendingIds } }, data: { status: 'cancelled' } })
    await tx.agentCard.updateMany({
      where: { waitRunId: { in: pendingIds }, status: 'open' }, data: { status: 'cancelled' },
    })
    const approvals = await tx.approvalRequest.findMany({
      where: { runId: { in: pendingIds }, status: 'pending', action: 'tool.invoke' },
      select: { id: true },
    })
    for (const approval of approvals) {
      await tx.approvalRequest.updateMany({
        where: { id: approval.id, status: 'pending' }, data: { status: 'expired' },
      })
      await updateApprovalCardsStatus(tx, { approvalId: approval.id, status: 'cancelled' })
    }
    await tx.outcomeJobAccessBlock.updateMany({
      where: { outcomeJobId: job.id, status: { in: ['waiting', 'ready', 'resuming'] } },
      data: { status: 'cancelled' },
    })
    return tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
  })
}

export type OutcomeJobArtifactInput = {
  kind: 'document' | 'attachment' | 'task' | 'external'
  resourceId: string
  summary?: string
  producedByAgentId?: string
  producedByRunId?: string
  disclosureBasis?: Prisma.InputJsonValue
}

/** Stores only a typed, origin-related reference; the presenter rechecks read ACL. */
export const addOutcomeJobArtifact = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  input: OutcomeJobArtifactInput,
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (!['working', 'needs_access', 'planning'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
  }
  if (input.producedByRunId) {
    const producerRun = await prisma.run.findFirst({
      where: { id: input.producedByRunId, outcomeJobId: job.id,
        ...(input.producedByAgentId ? { agentId: input.producedByAgentId } : {}) },
      select: { id: true },
    })
    if (!producerRun) throw new OutcomeJobError('OUTCOME_JOB_ARTIFACT_PRODUCER', 'Producer run is invalid.', 400)
  } else if (input.producedByAgentId) {
    throw new OutcomeJobError('OUTCOME_JOB_ARTIFACT_PRODUCER', 'A producer agent requires its job run.', 400)
  }
  let exists = false
  if (input.kind === 'document') {
    exists = Boolean(job.projectId && await prisma.knowledgePage.findFirst({
      where: { id: input.resourceId, organizationId: job.organizationId, projectId: job.projectId,
        deletedAt: null, OR: [{ privateToAgentId: null }, { privateToAgentId: input.producedByAgentId ?? '' }] },
      select: { id: true },
    }))
  } else if (input.kind === 'task') {
    exists = Boolean(await prisma.task.findFirst({ where: { id: input.resourceId,
      organizationId: job.organizationId,
      OR: [{ id: job.taskId ?? '' }, { projectId: job.projectId ?? '',
        OR: [{ ownerUserId: viewer.userId }, { createdByUserId: viewer.userId }] }] }, select: { id: true } }))
  } else if (input.kind === 'attachment') {
    const attachment = await prisma.attachment.findFirst({ where: {
      id: input.resourceId, organizationId: job.organizationId, removedAt: null,
      OR: [{ taskId: job.taskId ?? '' }, { uploaderId: viewer.userId }],
    }, select: { id: true } })
    exists = Boolean(attachment)
  } else {
    try {
      const url = new URL(input.resourceId)
      exists = url.protocol === 'https:' || url.protocol === 'http:'
    } catch { exists = false }
  }
  if (!exists) throw new OutcomeJobError('OUTCOME_JOB_ARTIFACT_INVALID', 'Artifact is unavailable.', 404)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id }, select: { artifacts: true } })
    const artifacts = parseOutcomeJobArtifacts(current.artifacts)
    const existing = artifacts.find(
      (entry) => entry.kind === input.kind && entry.resourceId === input.resourceId,
    )
    if (existing) {
      return {
        ...existing,
        outcomeJobId: job.id,
        organizationId: job.organizationId,
        createdAt: new Date(existing.createdAt),
        verifiedAt: existing.verifiedAt ? new Date(existing.verifiedAt) : null,
      }
    }
    const createdAt = new Date()
    const created = {
      id: randomUUID(),
      kind: input.kind,
      resourceId: input.resourceId,
      summary: input.summary ?? null,
      producedByAgentId: input.producedByAgentId ?? null,
      producedByRunId: input.producedByRunId ?? null,
      disclosureBasis: (input.disclosureBasis ?? []) as Prisma.JsonValue,
      // Existence is not viewer disclosure. The presentation read verifies ACL.
      verifiedAt: null,
      createdAt: createdAt.toISOString(),
    }
    await tx.outcomeJob.update({
      where: { id: job.id },
      data: { artifacts: serializeOutcomeJobArtifacts([...artifacts, created]) },
    })
    return {
      ...created,
      outcomeJobId: job.id,
      organizationId: job.organizationId,
      createdAt,
      verifiedAt: null,
    }
  })
}

