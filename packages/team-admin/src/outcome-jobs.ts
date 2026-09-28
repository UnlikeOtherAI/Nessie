import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { resolveLiveEntitlements } from '@nessie/runtime'
import { z } from 'zod'
import {
  OutcomeJobSetupProposalSchema,
  type AuthorizedActionContext,
  type CreateOutcomeJobBody,
  type OutcomeJobSetupProposal,
} from '@nessie/schemas'

export class OutcomeJobError extends Error {
  constructor(public readonly code: string, message: string, public readonly statusCode = 403) {
    super(message)
    this.name = 'OutcomeJobError'
  }
}

const liveRequester = async (prisma: PrismaClient, context: AuthorizedActionContext) => {
  if (context.actor.actorType !== 'user') {
    throw new OutcomeJobError('OUTCOME_JOB_USER_REQUIRED', 'An authorized person is required.')
  }
  const organizationId = context.tenant.organizationId
  const userId = context.actor.actorId
  const entitlements = await resolveLiveEntitlements(prisma, {
    organizationId,
    userId,
    ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}),
  })
  if (entitlements.kind === 'denied') {
    throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DENIED', 'Your organization access is unavailable.')
  }
  if (entitlements.kind === 'local') {
    const member = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { deactivatedAt: true },
    })
    if (!member || member.deactivatedAt) {
      throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DENIED', 'Your membership is inactive.')
    }
  }
  return { organizationId, userId, uoaMembershipVerified: entitlements.kind === 'uoa' }
}

export const requireOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const viewer = await liveRequester(prisma, context)
  const job = await prisma.outcomeJob.findFirst({
    where: { id: outcomeJobId, organizationId: viewer.organizationId, requesterUserId: viewer.userId },
  })
  if (!job) throw new OutcomeJobError('OUTCOME_JOB_NOT_FOUND', 'Job not found.', 404)
  return { job, viewer }
}

/** The source run and origin thread are server facts, not model-supplied authority. */
export const createOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  input: CreateOutcomeJobBody,
) => {
  const viewer = await liveRequester(prisma, context)
  if (input.rootRunId) {
    const run = await prisma.run.findFirst({
      where: { id: input.rootRunId, threadId: input.originThreadId, triggerMessage: { userId: viewer.userId } },
    })
    if (!run) throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'The originating run does not match.', 400)
    const existing = await prisma.outcomeJob.findUnique({ where: { rootRunId: input.rootRunId } })
    if (existing) {
      if (existing.organizationId !== viewer.organizationId || existing.requesterUserId !== viewer.userId) {
        throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'The originating run belongs to another requester.')
      }
      return existing
    }
  }
  const thread = await prisma.thread.findFirst({
    where: { id: input.originThreadId, channel: { organizationId: viewer.organizationId } },
  })
  if (!thread) throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'Origin thread not found.', 404)
  const lead = await prisma.agent.findFirst({
    where: { id: input.leadAgentId, organizationId: viewer.organizationId, deletedAt: null },
  })
  if (!lead) throw new OutcomeJobError('OUTCOME_JOB_LEAD_INVALID', 'Lead agent not found.', 404)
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

const validateProposalReferences = (proposal: OutcomeJobSetupProposal): void => {
  const keys = new Set<string>()
  for (const agent of proposal.proposedAgents) {
    if (keys.has(agent.key)) throw new OutcomeJobError('OUTCOME_JOB_DUPLICATE_AGENT', 'Proposed agent keys must be unique.', 400)
    keys.add(agent.key)
  }
  for (const member of proposal.members) {
    if (member.proposedAgentKey && !keys.has(member.proposedAgentKey)) {
      throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'A proposed specialist is missing.', 400)
    }
    if (member.proposedCoordinatorKey && !keys.has(member.proposedCoordinatorKey)) {
      throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'A proposed coordinator is missing.', 400)
    }
  }
}

export const proposeOutcomeJobSetup = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  input: OutcomeJobSetupProposal,
  proposedByAgentId?: string,
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
  }
  const proposal = OutcomeJobSetupProposalSchema.parse(input)
  validateProposalReferences(proposal)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const latest = await tx.outcomeJobSetupRevision.findFirst({
      where: { outcomeJobId: job.id }, orderBy: { revision: 'desc' }, select: { revision: true },
    })
    const revision = await tx.outcomeJobSetupRevision.create({
      data: {
        outcomeJobId: job.id,
        revision: (latest?.revision ?? 0) + 1,
        proposal: proposal as Prisma.InputJsonValue,
        proposedByAgentId: proposedByAgentId ?? null,
      },
    })
    await tx.outcomeJob.update({
      where: { id: job.id },
      data: { currentSetupRevisionId: revision.id, status: 'awaiting_setup' },
    })
    return revision
  })
}

/** Post may complete before this binding; retrying the bind is safe. */
export const bindOutcomeJobSetupCard = async (
  prisma: PrismaClient,
  outcomeJobId: string,
  revisionId: string,
  cardId: string,
) => {
  const card = await prisma.agentCard.findUnique({ where: { id: cardId }, select: { id: true, status: true } })
  if (!card || card.status !== 'open') throw new OutcomeJobError('OUTCOME_JOB_CARD_INVALID', 'Review card unavailable.', 409)
  const updated = await prisma.outcomeJobSetupRevision.updateMany({
    where: { id: revisionId, outcomeJobId, approvalCardId: null, approvedAt: null },
    data: { approvalCardId: cardId },
  })
  if (updated.count !== 1) {
    const revision = await prisma.outcomeJobSetupRevision.findUnique({ where: { id: revisionId } })
    if (revision?.approvalCardId !== cardId) {
      throw new OutcomeJobError('OUTCOME_JOB_CARD_INVALID', 'Review card does not match this proposal.', 409)
    }
  }
}

const assertJobSystemInvocation = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string; targetAgentId: string },
  systemSlug: string,
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  if (job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
  }
  const coordinator = await prisma.agent.findFirst({
    where: { id: input.coordinatorAgentId, organizationId: viewer.organizationId, deletedAt: null },
  })
  const target = await prisma.agent.findFirst({
    where: { id: input.targetAgentId, organizationId: viewer.organizationId, systemSlug, systemManaged: true, deletedAt: null },
  })
  if (!coordinator || !target || (job.leadAgentId !== coordinator.id && job.leadAgentId !== target.id)) {
    throw new OutcomeJobError('OUTCOME_JOB_SYSTEM_INVOCATION_DENIED', 'The job does not authorize this system assignment.')
  }
  return { job, target }
}

export const assertOutcomeJobDesignInvocation = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string; designerAgentId: string },
) => assertJobSystemInvocation(prisma, { ...input, targetAgentId: input.designerAgentId }, 'agent-designer')

export const assertOutcomeJobLeadInvocation = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string; managerAgentId: string },
) => assertJobSystemInvocation(prisma, { ...input, targetAgentId: input.managerAgentId }, 'delivery-manager')

export const getOutcomeJobExecutionBudget = async (prisma: PrismaClient, outcomeJobId: string) => {
  const job = await prisma.outcomeJob.findUnique({ where: { id: outcomeJobId } })
  if (!job || !job.approvedSetupRevisionId || job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job has no active approved setup.', 409)
  }
  const revision = await prisma.outcomeJobSetupRevision.findUnique({ where: { id: job.approvedSetupRevisionId } })
  if (!revision || !revision.approvedAt) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job setup is not approved.', 409)
  }
  const budget = OutcomeJobSetupProposalSchema.parse(revision.proposal).budget
  return { status: job.status, approvedSetupRevisionId: revision.id, ...budget }
}

const PinnedRoute = z.object({
  routeGraph: z.object({ stages: z.array(z.object({
    provider: z.string().min(1), model: z.string().min(1), role: z.string(),
  })).min(1) }),
  label: z.string().min(1),
  guidance: z.string().default(''),
  intendedUses: z.string().default(''),
  limitations: z.string().default(''),
  costSource: z.string().optional(),
  costUnit: z.string().optional(),
  estimatedUnitCost: z.number().nonnegative().optional(),
  pricingCurrency: z.string().optional(),
  pricingAsOf: z.string().optional(),
})

const resolveLiveProfileRoute = async (
  prisma: PrismaClient,
  organizationId: string,
  routingProfileId: string,
  revisionId: string,
) => {
  const profile = await prisma.inferenceRoutingProfile.findFirst({
    where: { id: routingProfileId, organizationId },
  })
  const revision = await prisma.inferenceRoutingProfileRevision.findFirst({
    where: { id: revisionId, profileId: routingProfileId, organizationId },
  })
  if (!profile || !revision || !profile.enabled || profile.lifecycleStatus !== 'approved') {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The selected model profile is unavailable.', 409)
  }
  const pinned = PinnedRoute.parse(revision.snapshot)
  if (pinned.routeGraph.stages.length !== 1 || pinned.routeGraph.stages[0]?.role !== 'executor') {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNSUPPORTED', 'This profile is not a single executable route.', 409)
  }
  const { provider, model } = pinned.routeGraph.stages[0]
  const providerRow = await prisma.inferenceProvider.findFirst({
    where: { organizationId, providerKey: provider },
  })
  if (providerRow && (!providerRow.enabled || providerRow.lifecycleStatus !== 'approved')) {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The profile provider is disabled.', 409)
  }
  if (providerRow) {
    const modelRow = await prisma.inferenceModel.findFirst({
      where: { organizationId, providerId: providerRow.id, model },
    })
    if (modelRow && (!modelRow.enabled || modelRow.lifecycleStatus !== 'approved')) {
      throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The profile model is disabled.', 409)
    }
  }
  return { profileId: profile.id, revisionId: revision.id, provider, model,
    ...PinnedRoute.omit({ routeGraph: true }).parse(pinned) }
}

export const listOutcomeJobProfileOptions = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const { viewer } = await requireOutcomeJob(prisma, context, outcomeJobId)
  const profiles = await prisma.inferenceRoutingProfile.findMany({
    where: { organizationId: viewer.organizationId, enabled: true, lifecycleStatus: 'approved',
      mode: 'single', currentRevisionId: { not: null } },
    orderBy: { label: 'asc' },
  })
  const options = []
  for (const profile of profiles) {
    if (!profile.currentRevisionId) continue
    try {
      options.push(await resolveLiveProfileRoute(
        prisma, viewer.organizationId, profile.id, profile.currentRevisionId,
      ))
    } catch (error) {
      if (!(error instanceof OutcomeJobError)) throw error
    }
  }
  return options
}

export const assertOutcomeJobSpecialistInvocation = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    outcomeJobId: string
    coordinatorAgentId: string
    specialistAgentId: string
  },
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  if (!job.approvedSetupRevisionId || !['working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job setup is not active.', 409)
  }
  const member = await prisma.outcomeJobSpecialist.findFirst({
    where: { outcomeJobId: job.id, organizationId: viewer.organizationId,
      coordinatorAgentId: input.coordinatorAgentId, specialistAgentId: input.specialistAgentId,
      setupRevisionId: job.approvedSetupRevisionId, enabled: true },
  })
  if (!member) throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_UNAVAILABLE', 'This job has no approved specialist assignment.')
  const target = await prisma.agent.findFirst({
    where: { id: member.specialistAgentId, organizationId: viewer.organizationId, deletedAt: null,
      AND: [buildVisibleAgentWhere(viewer)] },
  })
  if (!target || target.systemManaged || target.ownerUserId !== member.targetOwnerUserId) {
    throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_UNAVAILABLE', 'The specialist is no longer available.')
  }
  if (target.status === 'offline') {
    throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_OFFLINE', 'The specialist is offline.', 409)
  }
  const route = member.routingProfileId && member.routingProfileRevisionId
    ? await resolveLiveProfileRoute(prisma, viewer.organizationId,
      member.routingProfileId, member.routingProfileRevisionId)
    : undefined
  return { member, target, route }
}

export const listOutcomeJobSpecialists = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string },
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  if (!job.approvedSetupRevisionId) return []
  const members = await prisma.outcomeJobSpecialist.findMany({
    where: { outcomeJobId: job.id, setupRevisionId: job.approvedSetupRevisionId,
      coordinatorAgentId: input.coordinatorAgentId, enabled: true },
    include: { specialist: true },
  })
  return members.filter((member) => member.specialist.organizationId === viewer.organizationId
    && member.specialist.deletedAt === null).map((member) => ({
    id: member.id,
    specialistAgentId: member.specialistAgentId,
    name: member.specialist.name,
    purpose: member.purpose,
    lifetime: member.lifetime,
    routingProfileId: member.routingProfileId,
    routingProfileRevisionId: member.routingProfileRevisionId,
    available: member.specialist.status !== 'offline',
  }))
}

export const assertOutcomeJobResultReadable = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; delegationId: string },
) => {
  const { job } = await requireOutcomeJob(prisma, input.actorContext, input.outcomeJobId)
  const delegation = await prisma.agentDelegation.findFirst({
    where: { id: input.delegationId, outcomeJobId: job.id, organizationId: job.organizationId },
  })
  if (!delegation) throw new OutcomeJobError('OUTCOME_JOB_RESULT_NOT_FOUND', 'Assignment result not found.', 404)
  return { job, delegation }
}
