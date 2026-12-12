import { randomUUID } from 'node:crypto'
import type { Agent, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { parseOutcomeJobConfiguredAgents, resolveChannelOwningTeamId, serializeOutcomeJobConfiguredAgents } from '@nessie/db'
import { createAgentRecord } from './agent-create.js'
import { requireSpecialistAgent, resolveSpecialistViewer } from './agent-specialist-access.js'
import { specialistEdgeCreatesCycle, upsertAgentSpecialist } from './agent-specialists.js'
import { DELIVERY_MANAGER_BLUEPRINT } from './global-agent-blueprints.js'
import { OutcomeJobError, requireOutcomeJob } from './outcome-jobs.js'

/** A saved coordinator has reusable instructions only; it never inherits job inputs or grants. */
const savedCoordinator = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  job: { id: string; organizationId: string; requesterUserId: string; title: string; originThreadId: string },
): Promise<string> => {
  const reserved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM outcome_jobs WHERE id = ${job.id}::uuid FOR UPDATE`
    const row = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id }, select: { configuredAgents: true } })
    const entries = parseOutcomeJobConfiguredAgents(row.configuredAgents)
    const existing = entries.find((entry) => entry.proposedKey === 'saved:lead')
    if (existing) return existing
    const created = { id: randomUUID(), proposedKey: 'saved:lead', plannedAgentId: randomUUID(), agentId: null, createdAt: new Date() }
    await tx.outcomeJob.update({
      where: { id: job.id },
      data: { configuredAgents: serializeOutcomeJobConfiguredAgents([...entries, created]) },
    })
    return created
  })
  let agent = await prisma.agent.findUnique({ where: { id: reserved.plannedAgentId } })
  if (!agent) {
    const origin = await prisma.thread.findUniqueOrThrow({ where: { id: job.originThreadId },
      select: { channelId: true } })
    // The owning team of the job's room, never `Channel.teamId` (a system team
    // for a home DM).
    const teamId = await resolveChannelOwningTeamId(prisma, {
      channelId: origin.channelId, organizationId: job.organizationId,
    })
    if (!teamId) {
      throw new OutcomeJobError('OUTCOME_JOB_SAVED_LEAD_UNAVAILABLE', 'Save this team from inside a team.', 409)
    }
    try {
      await createAgentRecord(prisma, {
        sourceActor: context,
        id: reserved.plannedAgentId, organizationId: job.organizationId, ownerUserId: job.requesterUserId,
        teamId,
        name: `${job.title} team`.slice(0, 120), role: 'Delivery coordinator', visibility: 'private',
        systemPrompt: DELIVERY_MANAGER_BLUEPRINT.buildSystemPrompt({ organizationId: job.organizationId }),
      })
    } catch (error) {
      agent = await prisma.agent.findUnique({ where: { id: reserved.plannedAgentId } })
      if (!agent) throw error
    }
    agent = await prisma.agent.findUniqueOrThrow({ where: { id: reserved.plannedAgentId } })
  }
  if (agent.organizationId !== job.organizationId || agent.ownerUserId !== job.requesterUserId
    || agent.systemManaged || agent.deletedAt) {
    throw new OutcomeJobError('OUTCOME_JOB_SAVED_LEAD_UNAVAILABLE', 'The saved coordinator is no longer available.', 409)
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM outcome_jobs WHERE id = ${job.id}::uuid FOR UPDATE`
    const row = await tx.outcomeJob.findUniqueOrThrow({ where: { id: job.id }, select: { configuredAgents: true } })
    const entries = parseOutcomeJobConfiguredAgents(row.configuredAgents).map((entry) =>
      entry.id === reserved.id ? { ...entry, agentId: agent.id } : entry,
    )
    await tx.outcomeJob.update({
      where: { id: job.id },
      data: { configuredAgents: serializeOutcomeJobConfiguredAgents(entries) },
    })
  })
  return agent.id
}

/** Saving retains configuration through the ordinary roster service; it starts no work. */
export const saveOutcomeJobTeam = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  outcomeJobId: string,
) => {
  const { job } = await requireOutcomeJob(prisma, context, outcomeJobId)
  if (job.savedLeadAgentId && job.savedAt) return job
  if (!job.approvedSetupRevisionId) {
    throw new OutcomeJobError('OUTCOME_JOB_SETUP_REQUIRED', 'Approve a team before saving its arrangement.', 409)
  }
  const members = await prisma.outcomeJobSpecialist.findMany({
    where: { outcomeJobId: job.id, setupRevisionId: job.approvedSetupRevisionId, enabled: true },
  })
  if (!members.length) {
    throw new OutcomeJobError('OUTCOME_JOB_TEAM_EMPTY', 'This job has no specialist arrangement to save.', 409)
  }
  const viewer = await resolveSpecialistViewer(prisma, context)
  const lead = await prisma.agent.findUniqueOrThrow({ where: { id: job.leadAgentId } })
  const providedLead = lead.systemManaged
  const agents = new Map<string, Agent>()
  for (const id of new Set(members.flatMap((member) => [member.coordinatorAgentId, member.specialistAgentId]))) {
    if (providedLead && id === lead.id) continue
    const agent = await requireSpecialistAgent(prisma, viewer, id)
    if (!await viewer.canEdit(agent)) {
      throw new OutcomeJobError('OUTCOME_JOB_SAVE_PERMISSION_REQUIRED',
        'Saving this arrangement needs permission to configure each participating agent.')
    }
    agents.set(id, agent)
  }
  // A per-job override must not silently rewrite an agent's settings for every
  // other team or disappear on save. The Designer can prepare that change.
  for (const member of members) {
    const agent = agents.get(member.specialistAgentId)!
    if (member.routingProfileId && member.routingProfileId !== agent.routingProfileId) {
      throw new OutcomeJobError('OUTCOME_JOB_SAVE_PROFILE_REVIEW_REQUIRED',
        'Ask the Designer to review permanent model settings for this specialist before saving.', 409)
    }
  }
  const savedLeadAgentId = providedLead
    ? await savedCoordinator(prisma, context, job)
    : lead.id
  const mapped = members.map((member) => ({
    ...member, coordinatorAgentId: member.coordinatorAgentId === lead.id ? savedLeadAgentId : member.coordinatorAgentId,
  }))
  const existing = await prisma.agentSpecialist.findMany({ where: { organizationId: job.organizationId } })
  const edges = existing.map(({ coordinatorAgentId, specialistAgentId }) => ({ coordinatorAgentId, specialistAgentId }))
  for (const member of mapped) {
    if (specialistEdgeCreatesCycle(edges, member.coordinatorAgentId, member.specialistAgentId)) {
      throw new OutcomeJobError('OUTCOME_JOB_SAVE_CYCLE', 'This saved arrangement would create a delegation cycle.', 409)
    }
    edges.push(member)
  }
  for (const member of mapped) {
    const previous = existing.find((edge) => edge.coordinatorAgentId === member.coordinatorAgentId
      && edge.specialistAgentId === member.specialistAgentId)
    if (previous?.enabled && previous.purpose === member.purpose) continue
    await upsertAgentSpecialist(prisma, context, member.coordinatorAgentId, member.specialistAgentId, {
      enabled: true, purpose: member.purpose,
    })
  }
  return prisma.outcomeJob.update({ where: { id: job.id }, data: { savedLeadAgentId, savedAt: new Date() } })
}
