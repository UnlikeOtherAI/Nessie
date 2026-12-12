import { specialistHumanEntitlements } from './specialist-human-authority.js'
import { prepareSpecialistAuthorizer, consumeSpecialistAuthorizer } from './saved-specialist-authority.js'
import { preparePrivateTicketOwnerGrant, withPrivateTicketOwnerGoalReader,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { canUserReadDisclosureBasis, canUserReadRunDerivedRecord, type LiveEntitlements } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext, type GoalOwner, GoalRevisionSchema,
  ScheduledTriggerLaunchOriginSchema, redactDetectedSecrets, GoalSpecSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { requireOutcomeJob, OutcomeJobError } from './outcome-job-authority.js'
import { parseGoalMetadata } from './goal-policy.js'
import { resolveSpecialistViewer } from './agent-specialist-access.js'
import { findAccessibleTask, isTaskAccessibleToUser } from './task-access.js'
import { canModifyProject } from './resource-authority.js'

export const goalHash = (bytes: string): string => createHash('sha256').update(bytes, 'utf8').digest('hex')
export const requireGoalOwner = async (prisma: PrismaClient, context: AuthorizedActionContext, owner: GoalOwner,
  edit = false, liveEntitlements?: LiveEntitlements) => {
  if (owner.kind === 'outcome_job') {
    const { job, viewer } = await requireOutcomeJob(prisma, context, owner.id, liveEntitlements)
    return { row: job, viewer, threadId: job.originThreadId, agentId: job.leadAgentId }
  }
  if (context.actor.actorType === 'agent') {
    const work = await prisma.agentTicketWork.findFirst({ where: { id: owner.id,
      organizationId: context.tenant.organizationId, agentId: context.actor.actorId,
      threadId: context.actionContext.threadId } })
    const teamId = context.tenant.teamId
    if (!work || !teamId || context.actionContext.ticketWorkId !== work.id || !await findAccessibleTask(prisma, {
      organizationId: work.organizationId, teamId, userId: null, isOrganizationAdmin: false,
      agentId: work.agentId, unattended: true, origin: { kind: 'agent', agentId: work.agentId,
        runId: context.actionContext.correlationId ?? work.id },
    }, work.taskId)) throw new OutcomeJobError('GOAL_NOT_FOUND', 'Goal not found', 404)
    return { row: work, viewer: { organizationId: work.organizationId, userId: null, teamId },
      threadId: work.threadId, agentId: work.agentId }
  }
  if (context.actor.actorType !== 'user') throw new OutcomeJobError('GOAL_ACTOR_REQUIRED', 'A live actor is required')
  const resolved = await resolveSpecialistViewer(prisma, context, liveEntitlements)
  if (!resolved.teamId) throw new OutcomeJobError('GOAL_TEAM_REQUIRED', 'Select the ticket’s team', 403)
  const viewer = { ...resolved.actor, teamId: resolved.teamId,
    uoaMembershipVerified: resolved.entitlements.kind === 'uoa', isOrganizationAdmin: resolved.isOrganizationAdmin }
  const work = await prisma.agentTicketWork.findFirst({ where: {
    id: owner.id, organizationId: context.tenant.organizationId,
  } })
  if (!work || !await isTaskAccessibleToUser(prisma, viewer, work.taskId)
    || edit && !await canModifyProject(prisma, viewer, work.projectId)) {
    throw new OutcomeJobError('GOAL_NOT_FOUND', 'Goal not found', 404)
  }
  return { row: work, viewer, threadId: work.threadId, agentId: work.agentId }
}

/** Frozen admitted wording, never reconstructed from a summary or a live mutable source. */
export const loadGoalAssignment = async (prisma: PrismaClient, context: AuthorizedActionContext,
  owner: GoalOwner, expectedRevision?: number, sourceRevision?: number, liveEntitlements?: LiveEntitlements) => {
  const { row, viewer, threadId, agentId } = await requireGoalOwner(prisma, context, owner, false, liveEntitlements)
  liveEntitlements ??= context.actor.actorType === 'user'
    ? await specialistHumanEntitlements(prisma, context) : undefined
  const metadata = parseGoalMetadata(row.goalMetadata)
  if (!metadata) throw new OutcomeJobError('GOAL_NOT_FOUND', 'This work has no explicit goal', 404)
  const revision = GoalRevisionSchema.parse(metadata.revisions.at(-1))
  if (expectedRevision !== undefined && revision.revision !== expectedRevision) {
    throw new OutcomeJobError('GOAL_REVISION_CHANGED', 'The assignment revision changed', 409)
  }
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: threadId }, select: { channelId: true } })
  const admittedBlocks = []
  const archivedBlocks = []
  for (const frozen of metadata.revisions) {
    if (goalHash(frozen.bytes) !== frozen.sha256) {
      throw new OutcomeJobError('GOAL_ASSIGNMENT_CORRUPT', 'The admitted assignment hash does not match', 409)
    }
    let admittedSpec: unknown
    try { admittedSpec = (JSON.parse(frozen.bytes) as { specification?: unknown }).specification } catch {
      throw new OutcomeJobError('GOAL_ASSIGNMENT_CORRUPT', 'The admitted assignment format is invalid', 409)
    }
    const parsedSpec = GoalSpecSchema.safeParse(admittedSpec)
    if (!parsedSpec.success || JSON.stringify(parsedSpec.data) !== JSON.stringify(frozen.spec)) {
      throw new OutcomeJobError('GOAL_ASSIGNMENT_CORRUPT', 'Criteria do not match the exact admitted bytes', 409)
    }
    const lineage = frozen.sourceLineage
    const block = { revision: frozen.revision, bytes: frozen.bytes, sha256: frozen.sha256, sourceLineage: lineage }
    if (sourceRevision !== undefined ? frozen.revision !== sourceRevision
      : frozen.revision !== metadata.revisions[0]!.revision && frozen.revision !== revision.revision) {
      archivedBlocks.push(block)
      continue // Historical bytes remain durable; retrieval must revalidate their own source grants.
    }
    const sourceMessage = await prisma.message.findFirst({ where: { id: lineage.sourceMessageId,
      deletedAt: null }, select: { id: true } })
    if (!sourceMessage) {
      throw new OutcomeJobError('GOAL_SOURCE_REVOKED', 'The assignment source message is unavailable', 403)
    }
    if (viewer.userId === null) {
      if (!lineage.sourceTaskId || !('taskId' in row) || lineage.sourceTaskId !== row.taskId
        || lineage.basis.some((b) => b.scopeType !== 'project' || b.scopeId !== row.projectId)
        || lineage.privateSources.length) {
        throw new OutcomeJobError('GOAL_SOURCE_REVOKED', 'Ticket source is outside this actor’s authority', 403)
      }
    } else {
      if (!await canUserReadRunDerivedRecord(prisma, { organizationId: row.organizationId,
          userId: viewer.userId, liveEntitlements, uoaIdentity: context.actionContext.uoaIdentity,
            runId: lineage.sourceRunId })) {
        throw new OutcomeJobError('GOAL_SOURCE_REVOKED', 'A required assignment source is no longer readable', 403)
      }
      if (lineage.basis.length && !await canUserReadDisclosureBasis(prisma, {
        organizationId: row.organizationId, userId: viewer.userId,
        uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements, agentId, basis: lineage.basis,
        channelId: thread.channelId, messageId: lineage.sourceMessageId,
      })) throw new OutcomeJobError('GOAL_SOURCE_REVOKED', 'Assignment source access was revoked', 403)
    }
    admittedBlocks.push(block)
  }
  // Keep the exact original and current full effective specification active.
  // Intermediate revisions retain exact bytes/lineage outside the provider projection.
  const bytes = admittedBlocks.map((block) => block.bytes).join('\n\n')
  return { owner, revision: revision.revision, bytes, sha256: goalHash(bytes), admittedBlocks, archivedBlocks,
    sourceMessageId: revision.sourceLineage.sourceMessageId, sourceRunId: revision.sourceLineage.sourceRunId,
    sourceLineage: revision.sourceLineage, budgetRootRunId: metadata.budgetRootRunId,
    criteria: revision.spec.criteria, effectiveSpec: revision.spec }

}

/** Historical expansion uses the same owner and exact revision source gate as active admission. */
export const loadArchivedGoalRevision = async (prisma: PrismaClient, context: AuthorizedActionContext,
  owner: GoalOwner, revision: number, expectedHash: string, liveEntitlements?: LiveEntitlements) => {
  const assignment = await loadGoalAssignment(prisma, context, owner, undefined, revision, liveEntitlements)
  const block = assignment.admittedBlocks.find(item => item.revision === revision)
  if (!block) throw new OutcomeJobError('GOAL_NOT_FOUND', 'Archived assignment revision is unavailable', 404)
  if (block.sha256 !== expectedHash) throw new OutcomeJobError('GOAL_ASSIGNMENT_CORRUPT',
    'Archived assignment does not match its admitted evidence', 409)
  return block
}

/** Called only at explicit creation/amendment. Persist the exact admitted source once. */
export const admitGoalRevision = async (prisma: PrismaClient, context: AuthorizedActionContext, input: {
  sourceRunId: string; threadId: string; agentId: string; revision: number;
  spec: import('@nessie/schemas').GoalSpec
}) => {
  if (context.actor.actorType !== 'user') throw new OutcomeJobError('GOAL_ACTOR_REQUIRED',
    'An authorized person is required')
  const liveEntitlements = await specialistHumanEntitlements(prisma, context)
  const run = await prisma.run.findFirst({ where: { id: input.sourceRunId, threadId: input.threadId,
    agentId: input.agentId, triggerMessage: { userId: context.actor.actorId, deletedAt: null } },
  include: { triggerMessage: { include: { basisScopes: true, disclosureSources: true } }, basisScopes: true } })
  if (!run?.triggerMessage || !await canUserReadRunDerivedRecord(prisma, {
    organizationId: context.tenant.organizationId, userId: context.actor.actorId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements, runId: run.id,
  })) throw new OutcomeJobError('GOAL_ORIGIN_INVALID', 'The authorized source request is unavailable', 403)
  const safeSpec = GoalSpecSchema.parse(JSON.parse(redactDetectedSecrets(JSON.stringify(input.spec))))
  const bytes = JSON.stringify({ originalRequest: redactDetectedSecrets(run.triggerMessage.content),
    specification: safeSpec })
  return GoalRevisionSchema.parse({ revision: input.revision, spec: safeSpec, bytes, sha256: goalHash(bytes),
    sourceLineage: { sourceRunId: run.id, sourceMessageId: run.triggerMessage.id,
      basis: [...run.basisScopes, ...run.triggerMessage.basisScopes].map(({ scopeType,
        scopeId }) => ({ scopeType, scopeId })),
      privateSources: run.triggerMessage.disclosureSources.map(({ sourceAuthorUserId, sourceChannelId }) =>
        ({ sourceAuthorUserId, sourceChannelId })) },
    authorizedByUserId: context.actor.actorId, admittedAt: new Date().toISOString() })
}

/** Freeze the already-authorized run admission while its queue delivery exists. */
export const captureGoalAdmission = async (prisma: PrismaClient, rootRunId: string) => {
  const delivery = await prisma.queueJob.findFirst({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: rootRunId } }, orderBy: { enqueuedAt: 'desc' } })
  if (!delivery) throw new OutcomeJobError('GOAL_ADMISSION_UNAVAILABLE',
    'Start an admitted work turn before creating a goal', 409)
  return RunExecuteJobPayloadSchema.parse(delivery.payload)
}

/** Read-only child lookup through the existing durable delegation; never grants owner controls. */
const withInheritedGoalReader = async <T>(prisma: PrismaClient, context: AuthorizedActionContext,
  childRunId: string, archival: boolean, humanAuthority: HumanAuthorityAdmission | undefined,
  read: (reader: AuthorizedActionContext, owner: GoalOwner, live?: LiveEntitlements) => Promise<T>) => {
  const child = await prisma.run.findUniqueOrThrow({ where: { id: childRunId } })
  const delegation = await prisma.agentDelegation.findFirst({ where: {
    organizationId: context.tenant.organizationId, targetAgentId: child.agentId,
    ...(archival ? {} : { status: { in: ['queued', 'working', 'awaiting_input'] } }),
    OR: [{ targetRunId: child.id }, { invocationRuns: { some: { id: child.id } } }],
  }, include: { parentRun: true } })
  const source = delegation ? AuthorizedActionContextSchema.parse(delegation.actorContext) : null
  const subject = (actor: AuthorizedActionContext) => actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  if (!delegation || !source || !child.goalBudgetRootRunId
    || delegation.parentRun.goalBudgetRootRunId !== child.goalBudgetRootRunId
    || context.tenant.organizationId !== source.tenant.organizationId
    || !context.tenant.teamId || context.tenant.teamId !== source.tenant.teamId
    || subject(context) !== subject(source)
    || context.actor.actorType !== source.actor.actorType || context.actor.actorId !== source.actor.actorId) {
    throw new OutcomeJobError('GOAL_NOT_FOUND', 'Inherited goal assignment is unavailable', 404)
  }
  const root = await prisma.run.findUniqueOrThrow({ where: { id: child.goalBudgetRootRunId } })
  if (!root.goalOwnerId || !root.goalOwnerKind) {
    throw new OutcomeJobError('GOAL_NOT_FOUND', 'Inherited goal assignment is unavailable', 404)
  }
  const owner = { kind: root.goalOwnerKind as GoalOwner['kind'], id: root.goalOwnerId }
  const row = owner.kind === 'outcome_job'
    ? await prisma.outcomeJob.findUniqueOrThrow({ where: { id: owner.id } })
    : await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: owner.id } })
  const metadata = parseGoalMetadata(row.goalMetadata)
  if (!metadata?.admissionPayload) throw new OutcomeJobError('GOAL_ADMISSION_UNAVAILABLE',
    'The admitted owner authority is unavailable', 409)
  const admitted = metadata.admissionPayload.actorContext
  if (subject(admitted) !== subject(source) || admitted.tenant.teamId !== context.tenant.teamId) {
    throw new OutcomeJobError('GOAL_NOT_FOUND', 'Inherited goal authority does not match', 404)
  }
  if (owner.kind === 'ticket_work' && admitted.actor.actorType === 'agent') {
    const work = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: owner.id } })
    const origin = ScheduledTriggerLaunchOriginSchema.safeParse(work.ownerOrigin)
    if (!humanAuthority || !origin.success || origin.data.organizationId !== context.tenant.organizationId
      || origin.data.teamId !== context.tenant.teamId
      || JSON.stringify(origin.data) !== JSON.stringify(admitted.actionContext.authorizerOrigin)
      || JSON.stringify(origin.data) !== JSON.stringify(source.actionContext.authorizerOrigin)
      || JSON.stringify(origin.data) !== JSON.stringify(context.actionContext.authorizerOrigin)) {
      throw new OutcomeJobError('GOAL_ADMISSION_UNAVAILABLE', 'The original ticket goal authority is unavailable', 409)
    }
    const prepared = await preparePrivateTicketOwnerGrant(humanAuthority, { origin: origin.data,
      ownerUserId: origin.data.userId, ...(work.triggerId ? { triggerId: work.triggerId } : {}) })
    const value = await withPrivateTicketOwnerGoalReader(prisma, prepared.grant, { workId: work.id,
      rootRunId: root.id, organizationId: context.tenant.organizationId, teamId: context.tenant.teamId },
    (reader, live) => read(reader, owner, live))
    if (value === undefined) throw new OutcomeJobError('GOAL_ADMISSION_UNAVAILABLE',
      'The original ticket goal authority is unavailable', 409)
    return value
  }
  const binding = JSON.stringify([owner, metadata.admissionPayload.actorContext])
  const prepared = await prepareSpecialistAuthorizer(prisma, admitted, binding, humanAuthority)
  const reader = await consumeSpecialistAuthorizer(prisma, admitted, binding, prepared)
  return read(reader, owner)
}

export const loadInheritedGoalAssignment = async (prisma: PrismaClient, context: AuthorizedActionContext,
  childRunId: string, expectedRevision?: number, humanAuthority?: HumanAuthorityAdmission) => {
  return withInheritedGoalReader(prisma, context, childRunId, false, humanAuthority,
    (reader, owner, live) => loadGoalAssignment(prisma, reader, owner, expectedRevision, undefined, live))
}

/** Historical child reads retain the same persisted delegation and fresh caller authority. */
export const loadInheritedArchivedGoalRevision = async (prisma: PrismaClient, context: AuthorizedActionContext,
  childRunId: string, revision: number, expectedHash: string, humanAuthority?: HumanAuthorityAdmission) => {
  return withInheritedGoalReader(prisma, context, childRunId, true, humanAuthority,
    (reader, owner, live) => loadArchivedGoalRevision(prisma, reader, owner, revision, expectedHash, live))
}
