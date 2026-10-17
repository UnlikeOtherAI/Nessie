import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, selectedTeamIdOf } from '@nessie/db'
import { resolveLiveEntitlements, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext, type CreateOutcomeJobBody } from '@nessie/schemas'
import { buildAccessibleChannelWhere } from './agent-record.js'
import { isProjectAccessibleToUser } from './project-structure.js'

export class OutcomeJobError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode = 403) {
    super(message)
    this.name = 'OutcomeJobError'
  }
}

export type OutcomeJobDb = PrismaClient | Prisma.TransactionClient

const liveRequester = async (
  prisma: OutcomeJobDb,
  context: AuthorizedActionContext,
  uoaDeps?: ResolveLiveEntitlementsDeps,
) => {
  if (context.actor.actorType !== 'user') {
    throw new OutcomeJobError('OUTCOME_JOB_USER_REQUIRED', 'An authorized person is required.')
  }
  const organizationId = context.tenant.organizationId
  const userId = context.actor.actorId
  const entitlements = await resolveLiveEntitlements(prisma, {
    organizationId,
    userId,
    ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}),
  }, uoaDeps)
  if (entitlements.kind === 'denied') {
    throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DENIED', 'Your organization access is unavailable.')
  }
  const teamId = selectedTeamIdOf(context.tenant)
  if (entitlements.kind === 'uoa' && (!teamId || !entitlements.teamIds.includes(teamId))) {
    throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DENIED', 'You no longer belong to this team.')
  }
  let role = entitlements.kind === 'uoa' ? entitlements.organizationRole : null
  if (entitlements.kind === 'local') {
    const member = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { deactivatedAt: true, role: true },
    })
    if (!member || member.deactivatedAt) {
      throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DENIED', 'Your membership is inactive.')
    }
    role = member.role
  }
  return { organizationId, userId, uoaMembershipVerified: entitlements.kind === 'uoa',
    isOrganizationAdmin: Boolean(role && isAdminRole(role)), teamId }
}

export const requireOutcomeJob = async (
  prisma: OutcomeJobDb,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  uoaDeps?: ResolveLiveEntitlementsDeps,
) => {
  const viewer = await liveRequester(prisma, context, uoaDeps)
  const job = await prisma.outcomeJob.findFirst({
    where: { id: outcomeJobId, organizationId: viewer.organizationId, requesterUserId: viewer.userId },
  })
  if (!job) throw new OutcomeJobError('OUTCOME_JOB_NOT_FOUND', 'Job not found.', 404)
  const origin = await prisma.thread.findFirst({
    where: { id: job.originThreadId, channel: buildAccessibleChannelWhere(viewer) },
    select: { id: true },
  })
  if (!origin) throw new OutcomeJobError('OUTCOME_JOB_NOT_FOUND', 'Job not found.', 404)
  if (job.projectId) {
    if (!(await isProjectAccessibleToUser(prisma, viewer, job.projectId))) {
      throw new OutcomeJobError('OUTCOME_JOB_NOT_FOUND', 'Job not found.', 404)
    }
  }
  return { job, viewer }
}

/** The source run and origin thread are server facts, not model-supplied authority. */
export const createOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  input: CreateOutcomeJobBody,
) => {
  const viewer = await liveRequester(prisma, context)
  let sourceLeadAgentId: string | null = null
  if (input.rootRunId) {
    const run = await prisma.run.findFirst({
      where: { id: input.rootRunId, threadId: input.originThreadId, triggerMessage: { userId: viewer.userId } },
    })
    if (!run) throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'The originating run does not match.', 400)
    sourceLeadAgentId = run.agentId
    const existing = await prisma.outcomeJob.findUnique({ where: { rootRunId: input.rootRunId } })
    if (existing) {
      if (existing.organizationId !== viewer.organizationId || existing.requesterUserId !== viewer.userId) {
        throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'The originating run belongs to another requester.')
      }
      return existing
    }
  }
  const thread = await prisma.thread.findFirst({
    where: { id: input.originThreadId, channel: buildAccessibleChannelWhere(viewer) },
  })
  if (!thread) throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'Origin thread not found.', 404)
  const lead = await prisma.agent.findFirst({
    where: { id: input.leadAgentId, organizationId: viewer.organizationId, deletedAt: null },
  })
  if (!lead || (lead.systemManaged
    ? lead.systemSlug !== 'delivery-manager' && thread.agentId !== lead.id
      && sourceLeadAgentId !== lead.id
    : !(await prisma.agent.findFirst({
      where: { id: lead.id, AND: [buildVisibleAgentWhere(viewer)] }, select: { id: true },
    })))) {
    throw new OutcomeJobError('OUTCOME_JOB_LEAD_INVALID', 'Lead agent is not available.', 404)
  }
  if (input.projectId) {
    if (!(await isProjectAccessibleToUser(prisma, viewer, input.projectId))) {
      throw new OutcomeJobError('OUTCOME_JOB_PROJECT_INVALID', 'Project is not available.', 404)
    }
  }
  if (input.taskId) {
    const task = await prisma.task.findFirst({ where: { id: input.taskId,
      organizationId: viewer.organizationId, projectId: input.projectId ?? null,
      OR: [{ ownerUserId: viewer.userId }, { createdByUserId: viewer.userId }] }, select: { id: true } })
    if (!task) throw new OutcomeJobError('OUTCOME_JOB_TASK_INVALID', 'Task is not available.', 404)
  }
  const job = await prisma.outcomeJob.create({
    data: {
      organizationId: viewer.organizationId,
      requesterUserId: viewer.userId,
      originThreadId: input.originThreadId,
      rootRunId: input.rootRunId ?? null,
      leadAgentId: input.leadAgentId,
      projectId: input.projectId ?? null,
      taskId: input.taskId ?? null,
      title: input.title,
      outcome: input.outcome,
    },
  })
  if (input.rootRunId) {
    await prisma.run.update({ where: { id: input.rootRunId }, data: { outcomeJobId: job.id } })
  }
  return job
}

