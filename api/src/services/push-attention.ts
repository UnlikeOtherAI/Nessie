import type { Prisma, PrismaClient } from '@prisma/client'
import { resolveKnowledgeSpaceTeamId, selectedTeamIdOf } from '@nessie/db'
import { canReadSpace } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  consumePreparedLiveTeamPeople,
  prepareLiveTeamPeopleWithNames,
  PreparedLiveTeamPeopleError,
} from '@nessie/team-admin'

import { enqueueAttentionDispatch } from '../queue/pgqueue.js'

type AttentionTransaction = Pick<Prisma.TransactionClient,
  | 'agent'
  | 'agentBinding'
  | 'channelMember'
  | 'organization'
  | 'organizationMember'
  | 'organizationPrincipal'
  | 'productAccountLink'
  | 'project'
  | 'projectMember'
  | 'team'
  | 'teamMember'
  | 'knowledgeSpace'
  | 'userAlert'
  | '$executeRaw'
>
type PreparedAudienceTransaction = Pick<AttentionTransaction,
  'organization' | 'organizationMember' | 'organizationPrincipal' | 'productAccountLink' | 'team' | 'teamMember'
>

/** A one-use roster capability prepared before publication takes its write lock. */
export type PreparedTeamAttentionAudience = Readonly<{
  organizationId: string
  teamId: string
  uoaMembershipVerified: boolean
  consume: (tx: PreparedAudienceTransaction) => Promise<ReadonlySet<string>>
}>

export const prepareTeamAttentionAudience = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<PreparedTeamAttentionAudience | null> => {
  if (actor.actor.actorType !== 'user') return null
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId) return null
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const uoaIdentity = actor.actionContext.uoaIdentity
  const receipt = await prepareLiveTeamPeopleWithNames(prisma, {
    organizationId, teamId, userId, uoaIdentity,
  })
  return Object.freeze({
    organizationId,
    teamId,
    uoaMembershipVerified: Boolean(uoaIdentity),
    consume: async (tx: PreparedAudienceTransaction) => new Set(
      (await consumePreparedLiveTeamPeople(tx, receipt, {
        organizationId, teamId, userId, uoaIdentity,
      })).map((person) => person.userId),
    ),
  })
}

// Resolves the one owning agent's complete human audience in one set-based
// read. Publication only needs this for an agent-owned space: ordinary spaces
// must not pay for agent visibility at all, and per-member reads inside this
// interactive transaction would turn one publish into an N+1 query pattern.
const loadAgentAudience = async (
  tx: AttentionTransaction,
  input: { organizationId: string; ownerAgentId: string; liveTeamUserIds: ReadonlySet<string> },
): Promise<Set<string>> => {
  const agent = await tx.agent.findFirst({
    where: {
      id: input.ownerAgentId,
      organizationId: input.organizationId,
      systemManaged: false,
    },
    select: {
      id: true,
      ownerUserId: true,
      parentAgentId: true,
    },
  })
  if (!agent) return new Set()

  const bindings = await tx.agentBinding.findMany({
    where: { agentId: agent.id, channel: { organizationId: input.organizationId } },
    select: { channel: { select: { id: true, visibility: true } } },
  })
  const visibleUserIds = new Set<string>()
  if (agent.parentAgentId === null && agent.ownerUserId
    && input.liveTeamUserIds.has(agent.ownerUserId)) {
    visibleUserIds.add(agent.ownerUserId)
  }
  for (const binding of bindings) {
    if (binding.channel.visibility === 'public') {
      return new Set(['*'])
    }
    // A private channel's copied member list cannot establish a bound UOA
    // audience. Its exact live roster must be prepared before this transaction.
    const members = await tx.channelMember.findMany({
      where: { channelId: binding.channel.id },
      select: { userId: true },
    })
    for (const member of members) {
      if (input.liveTeamUserIds.has(member.userId)) visibleUserIds.add(member.userId)
    }
  }
  return visibleUserIds
}

/**
 * A newer assignment or publication supersedes every older unread generation
 * for the same target. Keep the old records for audit, but retire them before
 * creating the new one so an assignment-away/assign-back or re-publication
 * cannot make stale attention return to a person's badges.
 */
const retireSupersededAttention = async (
  tx: AttentionTransaction,
  input: {
    eventKey: string
    kind: 'knowledge_published' | 'task_assigned'
    knowledgePageId?: string
    organizationId: string
    taskId?: string
  },
): Promise<void> => {
  await tx.userAlert.updateMany({
    where: {
      kind: input.kind,
      organizationId: input.organizationId,
      readAt: null,
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.knowledgePageId ? { knowledgePageId: input.knowledgePageId } : {}),
      // The idempotent retry of this exact source event must keep its newly
      // created row unread. `null` is included for safe handling of any
      // historic generation created before event keys were introduced.
      OR: [{ eventKey: { not: input.eventKey } }, { eventKey: null }],
    },
    data: { readAt: new Date() },
  })
}

/**
 * Persist one recipient-private assignment alert and its queue outbox row.
 * This is deliberately called from the task mutation transaction: no task can
 * commit with an attention record but without a recoverable delivery job.
 */
export const createTaskAssignmentAttention = async (
  tx: AttentionTransaction,
  input: {
    actorUserId: string
    assigneeUserId: string | null
    eventKey: string
    organizationId: string
    projectId: string | null
    taskId: string
    teamId: string
  },
  audience: PreparedTeamAttentionAudience,
): Promise<void> => {
  await retireSupersededAttention(tx, {
    eventKey: input.eventKey,
    kind: 'task_assigned',
    organizationId: input.organizationId,
    taskId: input.taskId,
  })

  // There is no reachable Board doorway for a projectless task, nor a useful
  // notification when the actor just assigned the work to themself.
  if (!input.assigneeUserId || !input.projectId || input.assigneeUserId === input.actorUserId) {
    return
  }

  // The Board page is team-scoped. A live team receipt and an actual project
  // grant are both required before creating a deep link.
  if (audience.organizationId !== input.organizationId || audience.teamId !== input.teamId) {
    throw new PreparedLiveTeamPeopleError('binding_changed')
  }
  const liveTeamUserIds = await audience.consume(tx)
  if (!liveTeamUserIds.has(input.assigneeUserId)) return
  const projectMember = await tx.projectMember.findFirst({
    where: { projectId: input.projectId, userId: input.assigneeUserId },
    select: { id: true },
  })
  if (!projectMember) return

  const alert = await tx.userAlert.upsert({
    where: {
      userId_eventKey: { eventKey: input.eventKey, userId: input.assigneeUserId },
    },
    create: {
      actorUserId: input.actorUserId,
      eventKey: input.eventKey,
      kind: 'task_assigned',
      organizationId: input.organizationId,
      projectId: input.projectId,
      taskId: input.taskId,
      userId: input.assigneeUserId,
    },
    update: {},
    select: { id: true },
  })
  await enqueueAttentionDispatch(tx, { alertId: alert.id })
}

/**
 * Writes one publication alert for every active human who can presently read
 * the space. The same `canReadSpace` rule the reader uses decides recipients;
 * therefore no separate, gradually-diverging access heuristic exists here.
 */
export const createKnowledgePublicationAttention = async (
  tx: AttentionTransaction,
  input: {
    actorUserId: string | null
    organizationId: string
    pageId: string
    projectId: string
    spaceId: string
    versionId: string
  },
  audience: PreparedTeamAttentionAudience,
): Promise<void> => {
  const eventKey = `knowledge-published:${input.pageId}:${input.versionId}`
  const space = await tx.knowledgeSpace.findFirst({
    where: { id: input.spaceId, organizationId: input.organizationId, deletedAt: null },
    select: {
      channelId: true,
      createdBy: true,
      id: true,
      members: { where: { userId: { not: null } }, select: { userId: true } },
      ownerAgentId: true,
      privateToAgentId: true,
      projectId: true,
      sensitivityTier: true,
      teamId: true,
      visibility: true,
      writeRestricted: true,
    },
  })
  if (!space) return
  // A document is its space's team's, so only that team hears it was
  // published (docs/standards/team-model.md).
  const teamId = await resolveKnowledgeSpaceTeamId(tx, {
    organizationId: input.organizationId,
    spaceId: input.spaceId,
  })
  if (!teamId || audience.organizationId !== input.organizationId || audience.teamId !== teamId) {
    throw new PreparedLiveTeamPeopleError('binding_changed')
  }
  // Consume the opaque live roster only after the publication transaction has
  // rechecked the exact team binding and actor identity.
  const liveTeamUserIds = await audience.consume(tx)

  await retireSupersededAttention(tx, {
    eventKey,
    kind: 'knowledge_published',
    knowledgePageId: input.pageId,
    organizationId: input.organizationId,
  })

  const projectMembers = await tx.projectMember.findMany({
    where: { projectId: input.projectId },
    select: { userId: true },
  })

  const projectUserIds = new Set(projectMembers.map((member) => member.userId))
  const memberUserIds = space.members.flatMap((member) => member.userId ? [member.userId] : [])
  const agentAudience = space.ownerAgentId
    ? await loadAgentAudience(tx, {
      organizationId: input.organizationId,
      ownerAgentId: space.ownerAgentId,
      liveTeamUserIds,
    })
    : null
  for (const userId of liveTeamUserIds) {
    if (userId === input.actorUserId) continue
    const readable = canReadSpace({
      ...space,
      memberAgentIds: [],
      memberUserIds,
    }, {
      // Recipients are current members of the exact selected UOA team. The
      // alert carries no page content; delivery re-reads the page through the
      // version disclosure predicate before anything is shown.
      team: teamId ? {
        teamId,
        projectIds: new Set([space.projectId]),
        agentIds: new Set(space.ownerAgentId ? [space.ownerAgentId] : []),
      } : null,
      baseEntitled: true,
      bypass: false,
      organizationRole: null,
      uoaMembershipVerified: audience.uoaMembershipVerified,
      projectIds: projectUserIds.has(userId) ? new Set([input.projectId]) : new Set(),
      userId,
      visibleAgentIds: space.ownerAgentId && (
        agentAudience?.has('*') || agentAudience?.has(userId)
      )
        ? new Set([space.ownerAgentId])
        : new Set(),
    })
    if (!readable) continue
    const alert = await tx.userAlert.upsert({
      where: { userId_eventKey: { eventKey, userId } },
      create: {
        actorUserId: input.actorUserId,
        eventKey,
        kind: 'knowledge_published',
        knowledgePageId: input.pageId,
        organizationId: input.organizationId,
        projectId: input.projectId,
        userId,
      },
      update: {},
      select: { id: true },
    })
    await enqueueAttentionDispatch(tx, { alertId: alert.id })
  }
}
