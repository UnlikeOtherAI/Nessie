import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { resolveLiveEntitlements } from '@nessie/runtime'
import { z } from 'zod'
import { createAgentRecord } from './agent-create.js'
import { buildAccessibleChannelWhere } from './agent-record.js'
import { isProjectAccessibleToUser } from './project-structure.js'
import { updateApprovalCardsStatus } from './approval-card.js'
import {
  OutcomeJobSetupProposalSchema,
  isAdminRole,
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

type Db = PrismaClient | Prisma.TransactionClient

const liveRequester = async (prisma: Db, context: AuthorizedActionContext) => {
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
    isOrganizationAdmin: Boolean(role && isAdminRole(role)) }
}

export const requireOutcomeJob = async (
  prisma: Db,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const viewer = await liveRequester(prisma, context)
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
    where: { id: input.originThreadId, channel: buildAccessibleChannelWhere(viewer) },
  })
  if (!thread) throw new OutcomeJobError('OUTCOME_JOB_ORIGIN_INVALID', 'Origin thread not found.', 404)
  const lead = await prisma.agent.findFirst({
    where: { id: input.leadAgentId, organizationId: viewer.organizationId, deletedAt: null },
  })
  if (!lead || (lead.systemManaged
    ? lead.systemSlug !== 'delivery-manager' && thread.agentId !== lead.id
    : !(await prisma.agent.findFirst({ where: { id: lead.id, AND: [buildVisibleAgentWhere(viewer)] }, select: { id: true } })))) {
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
  const { job, viewer } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
  }
  const proposal = OutcomeJobSetupProposalSchema.parse(input)
  validateProposalReferences(proposal)
  const pinProfile = async (profileId: string, revisionId?: string) => {
    const profile = await prisma.inferenceRoutingProfile.findFirst({
      where: { id: profileId, organizationId: job.organizationId },
      select: { currentRevisionId: true },
    })
    if (!profile?.currentRevisionId || (revisionId && revisionId !== profile.currentRevisionId)) {
      throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The selected profile has changed.', 409)
    }
    await resolveLiveProfileRoute(prisma, job.organizationId, profileId, profile.currentRevisionId, true)
    return profile.currentRevisionId
  }
  for (const member of proposal.members) {
    for (const agentId of [member.coordinatorAgentId, member.specialistAgentId]) {
      if (!agentId) continue
      const agent = await prisma.agent.findFirst({ where: { id: agentId,
        organizationId: job.organizationId, deletedAt: null, AND: [buildVisibleAgentWhere(viewer)] } })
      if (!agent) throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'An agent is unavailable.', 404)
    }
    if (member.routingProfileId) member.routingProfileRevisionId = await pinProfile(
      member.routingProfileId, member.routingProfileRevisionId,
    )
  }
  for (const agent of proposal.proposedAgents) {
    if (agent.routingProfileId) agent.routingProfileRevisionId = await pinProfile(
      agent.routingProfileId, agent.routingProfileRevisionId,
    )
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
    if (current.status === 'completed' || current.status === 'stopped') {
      throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
    }
    for (const selection of [...proposal.members, ...proposal.proposedAgents]) {
      if (selection.routingProfileId && selection.routingProfileRevisionId) {
        await resolveLiveProfileRoute(tx, job.organizationId,
          selection.routingProfileId, selection.routingProfileRevisionId, true)
      }
    }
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

const PreparedApproval = z.object({
  accept: z.object({
    tool: z.literal('outcome_job_approve'),
    arguments: z.object({ jobId: z.string().uuid(), revisionId: z.string().uuid() }),
  }),
})

const verifySetupCardResponse = async (
  prisma: Db,
  job: { id: string; organizationId: string; requesterUserId: string; originThreadId: string },
  revision: { id: string; approvalCardId: string | null },
  responseMessageId: string,
): Promise<void> => {
  if (!revision.approvalCardId) {
    throw new OutcomeJobError('OUTCOME_JOB_APPROVAL_PROOF_INVALID', 'This proposal has no review card.', 409)
  }
  const card = await prisma.agentCard.findUnique({
    where: { id: revision.approvalCardId },
    include: { responseMessage: { select: { userId: true } }, run: { select: { outcomeJobId: true } } },
  })
  const prepared = PreparedApproval.safeParse(card?.preparedActions)
  if (!card || card.organizationId !== job.organizationId || card.threadId !== job.originThreadId
    || card.run.outcomeJobId !== job.id || card.status !== 'resolved'
    || card.resolvedActionKey !== 'accept' || card.resolvedByUserId !== job.requesterUserId
    || card.responseMessageId !== responseMessageId
    || card.responseMessage?.userId !== job.requesterUserId
    || !prepared.success || prepared.data.accept.arguments.jobId !== job.id
    || prepared.data.accept.arguments.revisionId !== revision.id) {
    throw new OutcomeJobError('OUTCOME_JOB_APPROVAL_PROOF_INVALID', 'Review response does not approve this setup.', 409)
  }
}

const applyApprovedOutcomeJobSetup = async (
  prisma: Db,
  job: { id: string; organizationId: string; requesterUserId: string;
    projectId: string | null; leadAgentId: string },
  revision: { id: string; proposal: Prisma.JsonValue },
  viewer: Awaited<ReturnType<typeof liveRequester>>,
): Promise<void> => {
  const proposal = OutcomeJobSetupProposalSchema.parse(revision.proposal)
  const createdByKey = new Map<string, string>()
  for (const definition of proposal.proposedAgents) {
    const proposedKey = `proposed:${revision.id}:${definition.key}`
    const reservation = await prisma.outcomeJobConfiguredAgent.upsert({
      where: { outcomeJobId_proposedKey: { outcomeJobId: job.id, proposedKey } },
      create: { outcomeJobId: job.id, proposedKey, plannedAgentId: randomUUID() },
      update: {},
    })
    let agent = await prisma.agent.findUnique({ where: { id: reservation.plannedAgentId } })
    if (!agent) {
      let route: Awaited<ReturnType<typeof resolveLiveProfileRoute>> | undefined
      if (definition.routingProfileId) {
        if (!definition.routingProfileRevisionId) {
          throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'A proposed agent profile is unavailable.', 409)
        }
        route = await resolveLiveProfileRoute(prisma, job.organizationId,
          definition.routingProfileId, definition.routingProfileRevisionId)
      }
      const toolPolicy = Object.fromEntries(definition.toolIds.map((id) => [id, true]))
      try {
        await createAgentRecord(prisma, {
          id: reservation.plannedAgentId,
          organizationId: job.organizationId,
          ownerUserId: job.requesterUserId,
          projectId: job.projectId ?? undefined,
          name: definition.name,
          role: definition.role,
          systemPrompt: definition.instructions,
          provider: route?.provider,
          model: route?.model,
          routingProfileId: definition.routingProfileId,
          visibility: proposal.scope.audience.kind === 'private' ? 'private' : 'team',
          toolPolicy,
        })
      } catch (error) {
        agent = await prisma.agent.findUnique({ where: { id: reservation.plannedAgentId } })
        if (!agent) throw error
      }
      agent = await prisma.agent.findUniqueOrThrow({ where: { id: reservation.plannedAgentId } })
    }
    await prisma.outcomeJobConfiguredAgent.update({
      where: { id: reservation.id }, data: { agentId: agent.id },
    })
    createdByKey.set(definition.key, agent.id)
  }
  for (const member of proposal.members) {
    const coordinatorAgentId = member.coordinatorAgentId
      ?? createdByKey.get(member.proposedCoordinatorKey ?? '')
    const specialistAgentId = member.specialistAgentId
      ?? createdByKey.get(member.proposedAgentKey ?? '')
    if (!coordinatorAgentId || !specialistAgentId) {
      throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'An approved agent is missing.', 409)
    }
    const [coordinator, target] = await Promise.all([
      prisma.agent.findFirst({ where: { id: coordinatorAgentId, organizationId: job.organizationId,
        deletedAt: null } }),
      prisma.agent.findFirst({ where: { id: specialistAgentId, organizationId: job.organizationId,
        deletedAt: null, AND: [buildVisibleAgentWhere(viewer)] } }),
    ])
    if (!coordinator || (coordinator.systemManaged && coordinator.id !== job.leadAgentId)
      || (!coordinator.systemManaged && !await prisma.agent.findFirst({
        where: { id: coordinator.id, AND: [buildVisibleAgentWhere(viewer)] }, select: { id: true },
      }))) {
      throw new OutcomeJobError('OUTCOME_JOB_COORDINATOR_UNAVAILABLE', 'An approved coordinator is missing.', 409)
    }
    if (!target || target.systemManaged) {
      throw new OutcomeJobError('OUTCOME_JOB_SPECIALIST_UNAVAILABLE', 'An approved specialist is missing.', 409)
    }
    const proposed = proposal.proposedAgents.find((agent) => agent.key === member.proposedAgentKey)
    const routingProfileId = member.routingProfileId ?? proposed?.routingProfileId
    const routingProfileRevisionId = member.routingProfileRevisionId ?? proposed?.routingProfileRevisionId
    if (routingProfileId && !routingProfileRevisionId) {
      throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'An approved profile is unavailable.', 409)
    }
    if (routingProfileId && routingProfileRevisionId) {
      await resolveLiveProfileRoute(prisma, job.organizationId, routingProfileId, routingProfileRevisionId)
    }
    await prisma.outcomeJobSpecialist.upsert({
      where: { outcomeJobId_coordinatorAgentId_specialistAgentId: {
        outcomeJobId: job.id, coordinatorAgentId, specialistAgentId,
      } },
      create: {
        outcomeJobId: job.id, organizationId: job.organizationId,
        coordinatorAgentId, specialistAgentId, setupRevisionId: revision.id,
        purpose: member.purpose, lifetime: member.lifetime,
        routingProfileId: routingProfileId ?? null,
        routingProfileRevisionId: routingProfileRevisionId ?? null,
        targetOwnerUserId: target.ownerUserId,
      },
      update: { setupRevisionId: revision.id, purpose: member.purpose,
        routingProfileId: routingProfileId ?? null,
        routingProfileRevisionId: routingProfileRevisionId ?? null,
        targetOwnerUserId: target.ownerUserId, enabled: true },
    })
  }
  const updated = await prisma.outcomeJob.updateMany({
    where: { id: job.id, approvedSetupRevisionId: revision.id,
      currentSetupRevisionId: revision.id, status: 'awaiting_setup' },
    data: { status: 'working' },
  })
  if (updated.count !== 1) {
    throw new OutcomeJobError('OUTCOME_JOB_PROPOSAL_STALE', 'This setup is no longer current.', 409)
  }
}

export const approveOutcomeJobSetup = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  input: { revisionId: string; responseMessageId: string },
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, context, outcomeJobId)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const current = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
    if (current.currentSetupRevisionId !== input.revisionId
      || ['completed', 'stopped'].includes(current.status)) {
      throw new OutcomeJobError('OUTCOME_JOB_PROPOSAL_STALE', 'This setup is no longer current.', 409)
    }
    const revision = await tx.outcomeJobSetupRevision.findFirst({
      where: { id: input.revisionId, outcomeJobId: job.id },
    })
    if (!revision) throw new OutcomeJobError('OUTCOME_JOB_PROPOSAL_STALE', 'Setup revision not found.', 409)
    await verifySetupCardResponse(tx, current, revision, input.responseMessageId)
    if (revision.approvedAt && current.approvedSetupRevisionId === revision.id
      && current.status === 'working') return current
    if (revision.approvedAt) {
      throw new OutcomeJobError('OUTCOME_JOB_PROPOSAL_STALE', 'This setup approval is incomplete.', 409)
    }
    await tx.outcomeJobSetupRevision.update({ where: { id: revision.id },
      data: { approvedAt: new Date(), approvedByUserId: job.requesterUserId } })
    await tx.outcomeJob.update({ where: { id: job.id },
      data: { approvedSetupRevisionId: revision.id } })
    await applyApprovedOutcomeJobSetup(tx, job, revision, viewer)
    return tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
  }, { timeout: 30000 })
}

const assertJobSystemInvocation = async (
  prisma: Db,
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
  prisma: Db,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string; designerAgentId: string },
) => assertJobSystemInvocation(prisma, { ...input, targetAgentId: input.designerAgentId }, 'agent-designer')

export const assertOutcomeJobLeadInvocation = async (
  prisma: Db,
  input: { actorContext: AuthorizedActionContext; outcomeJobId: string; coordinatorAgentId: string; managerAgentId: string },
) => assertJobSystemInvocation(prisma, { ...input, targetAgentId: input.managerAgentId }, 'delivery-manager')

export const getOutcomeJobExecutionBudget = async (prisma: Db, outcomeJobId: string) => {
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

/** Read-only historical details remain inspectable after a route is disabled. */
export const parsePinnedOutcomeProfileRevision = (snapshot: Prisma.JsonValue) =>
  PinnedRoute.parse(snapshot)

export const resolveLiveProfileRoute = async (
  prisma: Db,
  organizationId: string,
  routingProfileId: string,
  revisionId: string,
  requireCurrentApproval = false,
) => {
  const profile = await prisma.inferenceRoutingProfile.findFirst({
    where: { id: routingProfileId, organizationId },
  })
  const revision = await prisma.inferenceRoutingProfileRevision.findFirst({
    where: { id: revisionId, profileId: routingProfileId, organizationId },
  })
  if (!profile || !revision || !profile.enabled || profile.lifecycleStatus === 'deprecated'
    || (requireCurrentApproval && (profile.lifecycleStatus !== 'approved'
      || profile.currentRevisionId !== revision.id))) {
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
        prisma, viewer.organizationId, profile.id, profile.currentRevisionId, true,
      ))
    } catch (error) {
      if (!(error instanceof OutcomeJobError)) throw error
    }
  }
  return options
}

/** A saved ordinary specialist selects its currently approved executable route. */
export const resolveAgentRoutingProfileRoute = async (
  prisma: Db,
  organizationId: string,
  routingProfileId: string,
) => {
  const profile = await prisma.inferenceRoutingProfile.findFirst({
    where: { id: routingProfileId, organizationId }, select: { currentRevisionId: true },
  })
  if (!profile?.currentRevisionId) {
    throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'The selected profile is unavailable.', 409)
  }
  return resolveLiveProfileRoute(prisma, organizationId, routingProfileId, profile.currentRevisionId, true)
}

export const assertPinnedAgentRoutingProfileRoute = (
  prisma: Db, organizationId: string, routingProfileId: string, revisionId: string,
) => resolveLiveProfileRoute(prisma, organizationId, routingProfileId, revisionId)

export const assertOutcomeJobSpecialistInvocation = async (
  prisma: Db,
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

/** Completion is a lead judgement; a concise chat answer needs no file row. */
export const finishOutcomeJob = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.status === 'completed') return job
  if ((job.currentSetupRevisionId && !job.approvedSetupRevisionId)
    || !['planning', 'working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not ready to finish.', 409)
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
    const closed = await tx.outcomeJob.updateMany({
      where: { id: job.id, status: { in: ['planning', 'working', 'needs_access'] } },
      data: { status: 'completed', completedAt: new Date() },
    })
    if (closed.count !== 1) throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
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
  if (job.status === 'stopped') return job
  if (job.status === 'completed') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'Completed work cannot be stopped.', 409)
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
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
  return prisma.outcomeJobArtifact.upsert({
    where: { outcomeJobId_kind_resourceId: { outcomeJobId: job.id,
      kind: input.kind, resourceId: input.resourceId } },
    create: { outcomeJobId: job.id, organizationId: job.organizationId,
      kind: input.kind, resourceId: input.resourceId, summary: input.summary,
      producedByAgentId: input.producedByAgentId ?? null,
      producedByRunId: input.producedByRunId ?? null,
      disclosureBasis: input.disclosureBasis ?? [],
      // Existence is not viewer disclosure. The presentation read verifies ACL.
      verifiedAt: null },
    update: {},
  })
}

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
  if ((job.currentSetupRevisionId && !job.approvedSetupRevisionId)
    || !['planning', 'working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not active.', 409)
  }
  if (!z.string().uuid().safeParse(input.resourceId).success
    || (input.toolId && !z.string().uuid().safeParse(input.toolId).success)
    || (input.resourceKind === 'connector_tool' && !input.toolId)
    || (input.resourceKind === 'executor' && !input.grantOperationKey)
    || (input.resourceKind === 'browser' && (input.toolId || input.grantOperationKey))) {
    throw new OutcomeJobError('OUTCOME_JOB_ACCESS_DESCRIPTOR_INVALID', 'Access target is invalid.', 400)
  }
  const run = await prisma.run.findFirst({
    where: { id: input.runId, outcomeJobId: job.id, agentId: input.agentId },
    select: { id: true },
  })
  if (!run) throw new OutcomeJobError('OUTCOME_JOB_RUN_INVALID', 'The blocked run does not belong to this job.', 400)
  if (input.delegationId) {
    const delegation = await prisma.agentDelegation.findFirst({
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
  const existing = await prisma.outcomeJobAccessBlock.findUnique({
    where: { outcomeJobId_operationKey: { outcomeJobId: job.id, operationKey: input.operationKey } },
  })
  if (existing) {
    if (existing.runId !== input.runId || existing.agentId !== input.agentId
      || existing.resourceRef !== resourceRef) {
      throw new OutcomeJobError('OUTCOME_JOB_ACCESS_CONFLICT', 'The operation key already names another access request.', 409)
    }
    return existing
  }
  const block = await prisma.outcomeJobAccessBlock.create({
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
  await prisma.outcomeJob.updateMany({
    where: { id: job.id, status: 'working' }, data: { status: 'needs_access' },
  })
  return block
}

/** Exact verifier and existing run-resume core execute in this same claim. */
export const claimOutcomeJobAccessContinuation = async <T>(
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  blockId: string,
  callbacks: {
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
    }) => Promise<T>
  },
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (!['working', 'needs_access'].includes(job.status)) {
    throw new OutcomeJobError('OUTCOME_JOB_NOT_ACTIVE', 'The job is not active.', 409)
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`outcome-job:${job.id}`}, 0))`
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
    const resumed = await callbacks.resume(tx, block)
    await tx.outcomeJobAccessBlock.update({
      where: { id: block.id }, data: { status: 'resolved', resolvedAt: new Date() },
    })
    const remaining = await tx.outcomeJobAccessBlock.count({
      where: { outcomeJobId: job.id, status: 'waiting' },
    })
    if (remaining === 0) await tx.outcomeJob.updateMany({
      where: { id: job.id, status: 'needs_access' }, data: { status: 'working' },
    })
    return resumed
  })
}
