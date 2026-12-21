import { captureHumanAuthorityReference } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'

import { z } from 'zod'
import { OutcomeJobSetupProposalSchema, type AuthorizedActionContext,
  type OutcomeJobSetupProposal } from '@nessie/schemas'
import { createAgentRecord } from './agent-create.js'
import { resolveSpecialistViewer } from './agent-specialist-access.js'
import { specialistEdgeCreatesCycle } from './agent-specialists.js'
import { OutcomeJobError, requireOutcomeJob, type OutcomeJobDb } from './outcome-job-authority.js'
import { resolveLiveProfileRoute } from './outcome-job-profiles.js'

// A private job does not make its output private. Older setup cards did
// not state who could read the drafts and cannot authorize their release.
const validateDestination = ({ scope: { destination } }: OutcomeJobSetupProposal): void => {
  const outbox = destination?.kind === 'external' && destination.ref === 'clients_outbox'
  if (outbox !== (destination?.audience === 'team')) {
    throw new OutcomeJobError('OUTCOME_JOB_PROPOSAL_STALE',
      'Set destination.audience to "team" for the shared Clients Outbox only. Present a new proposal.', 409)
  }
}

const validateProposalReferences = (proposal: OutcomeJobSetupProposal): void => {
  const keys = new Set<string>()
  for (const agent of proposal.proposedAgents) {
    if (keys.has(agent.key)) throw new OutcomeJobError('OUTCOME_JOB_DUPLICATE_AGENT', 'Proposed agent keys must be unique.', 400)
    keys.add(agent.key)
  }
  const edges: Array<{ coordinatorAgentId: string; specialistAgentId: string }> = []
  for (const member of proposal.members) {
    if (member.proposedAgentKey && !keys.has(member.proposedAgentKey)) {
      throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'A proposed specialist is missing.', 400)
    }
    if (member.proposedCoordinatorKey && !keys.has(member.proposedCoordinatorKey)) {
      throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'A proposed coordinator is missing.', 400)
    }
    const coordinatorAgentId = member.coordinatorAgentId ?? `proposed:${member.proposedCoordinatorKey}`
    const specialistAgentId = member.specialistAgentId ?? `proposed:${member.proposedAgentKey}`
    if (specialistEdgeCreatesCycle(edges, coordinatorAgentId, specialistAgentId)) {
      throw new OutcomeJobError('OUTCOME_JOB_TEAM_CYCLE', 'A proposed team cannot contain a cycle.', 409)
    }
    edges.push({ coordinatorAgentId, specialistAgentId })
  }
}

export const proposeOutcomeJobSetup = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
  input: OutcomeJobSetupProposal,
  proposedByAgentId?: string,
  proposedByRunId?: string,
) => {
  const { job, viewer } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.status === 'completed' || job.status === 'stopped') {
    throw new OutcomeJobError('OUTCOME_JOB_CLOSED', 'This job is closed.', 409)
  }
  const proposal = OutcomeJobSetupProposalSchema.parse(input)
  validateDestination(proposal)
  validateProposalReferences(proposal)
  if (proposedByRunId) {
    const proposer = await prisma.run.findFirst({ where: { id: proposedByRunId,
      outcomeJobId: job.id, ...(proposedByAgentId ? { agentId: proposedByAgentId } : {}) },
    select: { id: true } })
    if (!proposer) throw new OutcomeJobError('OUTCOME_JOB_PROPOSER_INVALID', 'Proposing run is invalid.', 400)
  }
  const editor = await resolveSpecialistViewer(prisma, context)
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
        organizationId: job.organizationId, deletedAt: null } })
      if (!agent) throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'An agent is unavailable.', 404)
      if (agent.systemManaged && agent.id === job.leadAgentId && agentId === member.coordinatorAgentId) continue
      const visible = await prisma.agent.findFirst({
        where: { id: agent.id, AND: [viewer.agentWhere] }, select: { id: true },
      })
      if (agent.systemManaged || !visible || !await editor.canEdit(agent)) {
        throw new OutcomeJobError('OUTCOME_JOB_ENLISTMENT_DENIED', 'Editing both agents is required.', 403)
      }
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
    await requireOutcomeJob(tx, context, job.id)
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
        proposedByRunId: proposedByRunId ?? null,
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
    arguments: z.object({
      jobId: z.string().uuid(), revisionId: z.string().uuid(), outboxAudience: z.literal('team').optional(),
    }),
  }),
})

const verifySetupCardResponse = async (
  prisma: OutcomeJobDb,
  job: { id: string; organizationId: string; requesterUserId: string; originThreadId: string },
  revision: { id: string; approvalCardId: string | null; proposal: Prisma.JsonValue },
  responseMessageId: string,
): Promise<void> => {
  if (!revision.approvalCardId) {
    throw new OutcomeJobError('OUTCOME_JOB_APPROVAL_PROOF_INVALID', 'This proposal has no review card.', 409)
  }
  const card = await prisma.agentCard.findUnique({
    where: { id: revision.approvalCardId },
    include: {
      responseMessage: { select: { userId: true, deletedAt: true, threadId: true, role: true } },
      run: { select: { outcomeJobId: true } },
    },
  })
  const prepared = PreparedApproval.safeParse(card?.preparedActions)
  const { scope } = OutcomeJobSetupProposalSchema.parse(revision.proposal)
  // A worker predating destination audiences could present a new revision
  // without displaying the disclosure. Only the presenting worker stamps it.
  if (!card || card.organizationId !== job.organizationId || card.threadId !== job.originThreadId
    || card.run.outcomeJobId !== job.id || card.status !== 'resolved'
    || card.resolvedActionKey !== 'accept' || card.resolvedByUserId !== job.requesterUserId
    || card.responseMessageId !== responseMessageId
    || card.responseMessage?.userId !== job.requesterUserId || card.responseMessage.deletedAt
    || card.responseMessage.threadId !== job.originThreadId || card.responseMessage.role !== 'user'
    || !prepared.success || prepared.data.accept.arguments.jobId !== job.id
    || prepared.data.accept.arguments.outboxAudience !== scope.destination?.audience
    || prepared.data.accept.arguments.revisionId !== revision.id) {
    throw new OutcomeJobError('OUTCOME_JOB_APPROVAL_PROOF_INVALID', 'Review response does not approve this setup.', 409)
  }
}

// A typed acceptance and a button press authorize exactly the same scope.
// Later owner turns also require the original approval to remain verifiable.
export const isApprovedOutcomeDraftAssignment = async (prisma: OutcomeJobDb, input: {
  jobId: string; organizationId: string; threadId: string; userId: string; messageId: string
  coordinatorAgentId: string; targetAgentId: string; toolName: string; responseCardId: string | null
}): Promise<boolean> => {
  const job = await prisma.outcomeJob.findFirst({ where: { id: input.jobId, organizationId: input.organizationId,
    originThreadId: input.threadId, requesterUserId: input.userId, status: 'working' } })
  if (!job?.approvedSetupRevisionId || job.currentSetupRevisionId !== job.approvedSetupRevisionId) return false
  const revision = await prisma.outcomeJobSetupRevision.findFirst({ where: {
    outcomeJobId: job.id, id: job.approvedSetupRevisionId, approvedAt: { not: null }, approvedByUserId: input.userId,
  } })
  if (!revision || !await prisma.outcomeJobSpecialist.count({ where: {
    outcomeJobId: job.id, setupRevisionId: revision.id, enabled: true,
    coordinatorAgentId: input.coordinatorAgentId, specialistAgentId: input.targetAgentId,
  } })) return false
  const { scope } = OutcomeJobSetupProposalSchema.parse(revision.proposal)
  if (scope.destination?.kind !== 'external' || scope.destination.ref !== 'clients_outbox'
    || scope.destination.audience !== 'team' || !scope.allowedActions.includes(input.toolName)) return false
  try {
    if (!revision.approvalCardId
      || input.responseCardId && input.responseCardId !== revision.approvalCardId) return false
    const responseId = input.responseCardId ? input.messageId : (await prisma.agentCard.findUnique({
      where: { id: revision.approvalCardId }, select: { responseMessageId: true },
    }))?.responseMessageId
    if (!responseId) return false
    await verifySetupCardResponse(prisma, job, revision, responseId)
    return true
  } catch (error) {
    if (error instanceof OutcomeJobError && error.code === 'OUTCOME_JOB_APPROVAL_PROOF_INVALID') return false
    throw error
  }
}

const applyApprovedOutcomeJobSetup = async (
  prisma: OutcomeJobDb,
  job: { id: string; organizationId: string; requesterUserId: string;
    projectId: string | null; leadAgentId: string; originThreadId: string },
  revision: { id: string; proposal: Prisma.JsonValue },
  viewer: Awaited<ReturnType<typeof requireOutcomeJob>>['viewer'],
  editor: Awaited<ReturnType<typeof resolveSpecialistViewer>>,
  sourceActor: AuthorizedActionContext,
): Promise<void> => {
  const proposal = OutcomeJobSetupProposalSchema.parse(revision.proposal)
  const origin = await prisma.thread.findUniqueOrThrow({ where: { id: job.originThreadId },
    select: { channelId: true } })
  // The owning team of the job's room, never `Channel.teamId` (a system team
  // for a home DM).
  const teamId = await resolveChannelOwningTeamId(prisma, {
    channelId: origin.channelId, organizationId: job.organizationId,
  })
  if (!teamId) {
    throw new OutcomeJobError('OUTCOME_JOB_AGENT_REFERENCE', 'Approve this setup from inside a team.', 409)
  }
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
      const incoming = proposal.members.filter((member) => member.proposedAgentKey === definition.key
        && member.routingProfileId && member.routingProfileRevisionId)
      const distinctIncoming = new Set(incoming.map((member) =>
        `${member.routingProfileId}:${member.routingProfileRevisionId}`))
      const selectedProfileId = definition.routingProfileId
        ?? (distinctIncoming.size === 1 ? incoming[0]?.routingProfileId : undefined)
      const selectedRevisionId = definition.routingProfileRevisionId
        ?? (distinctIncoming.size === 1 ? incoming[0]?.routingProfileRevisionId : undefined)
      let route: Awaited<ReturnType<typeof resolveLiveProfileRoute>> | undefined
      if (selectedProfileId) {
        if (!selectedRevisionId) {
          throw new OutcomeJobError('OUTCOME_JOB_PROFILE_UNAVAILABLE', 'A proposed agent profile is unavailable.', 409)
        }
        route = await resolveLiveProfileRoute(prisma, job.organizationId,
          selectedProfileId, selectedRevisionId)
      }
      const toolPolicy = Object.fromEntries(definition.toolIds.map((id) => [id, true]))
      try {
        await createAgentRecord(prisma, {
          sourceActor,
          id: reservation.plannedAgentId,
          organizationId: job.organizationId,
          ownerUserId: job.requesterUserId,
          projectId: job.projectId ?? undefined,
          teamId,
          name: definition.name,
          role: definition.role,
          systemPrompt: definition.instructions,
          provider: route?.provider,
          model: route?.model,
          routingProfileId: selectedProfileId,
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
        deletedAt: null, AND: [viewer.agentWhere] } }),
    ])
    if (!coordinator || (coordinator.systemManaged && coordinator.id !== job.leadAgentId)
      || (!coordinator.systemManaged && !await prisma.agent.findFirst({
        where: { id: coordinator.id, AND: [viewer.agentWhere] }, select: { id: true },
      })) || (!coordinator.systemManaged && !await editor.canEdit(coordinator))) {
      throw new OutcomeJobError('OUTCOME_JOB_COORDINATOR_UNAVAILABLE', 'An approved coordinator is missing.', 409)
    }
    if (!target || target.systemManaged || !await editor.canEdit(target)) {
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
      update: { setupRevisionId: revision.id, purpose: member.purpose, lifetime: member.lifetime,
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
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  return prisma.$transaction(async (tx) => {
    await requireOutcomeJob(tx, context, job.id)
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
    validateDestination(OutcomeJobSetupProposalSchema.parse(revision.proposal))
    if (revision.approvedAt && current.approvedSetupRevisionId === revision.id
      && ['working', 'needs_access'].includes(current.status)) return current
    if (revision.approvedAt) {
      throw new OutcomeJobError('OUTCOME_JOB_PROPOSAL_STALE', 'This setup approval is incomplete.', 409)
    }
    await tx.outcomeJobSetupRevision.update({ where: { id: revision.id },
      data: { approvedAt: new Date(), approvedByUserId: job.requesterUserId,
        approvedActorContext: captureHumanAuthorityReference(context) } })
    await tx.outcomeJob.update({ where: { id: job.id },
      data: { approvedSetupRevisionId: revision.id } })
    const live = await requireOutcomeJob(tx, context, job.id)
    const currentEditor = await resolveSpecialistViewer(tx, context)
    await applyApprovedOutcomeJobSetup(tx, job, revision, live.viewer, currentEditor, context)
    return tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })
  }, { timeout: 30000 })
}

