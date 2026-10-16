import type { Prisma, PrismaClient, TaskStatus } from '@prisma/client'
import { taskInTeamWhere } from '@nessie/db'
import { parseUserId, type AuthorizedActionContext, type TaskEventOrigin, type UoaSessionIdentity } from '@nessie/schemas'

import { isAgentAccessibleToActor } from './access-checks.js'
import { projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { mapProjectTaskWithCount } from './task-attachments.js'
import { taskEventAuthorship } from './task-access.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import { applyTicketWorkAssignment } from './ticket-work-teardown.js'
import { resolveOutboundAssignee, type BoardSourceWriteBack, type BoardSourceWriteBackError } from './board-source-writeback.js'
import { externalTenantKeyFor } from './board-source-identity.js'
import { handProviderIssueToWorkerOwner } from './ticket-worker-source-owner.js'
import { listLiveTeamPeople, listLiveTeamPeopleWithNames } from './live-team-people.js'
import { PreparedLiveTeamPeopleError } from './prepared-live-team-people.js'

export type AssignableProjectTaskUser = { id: string; displayName: string }

export const isAssignableProjectTaskUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<boolean> => (await listLiveTeamPeople(prisma, input))
  .some((person) => person.userId === input.userId)

export const listAssignableProjectTaskUsers = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<AssignableProjectTaskUser[]> => (await listLiveTeamPeopleWithNames(prisma, input))
  .flatMap(({ userId, displayName }) => displayName?.trim()
    ? [{ id: parseUserId(userId), displayName: displayName.trim() }]
    : [])

export type ProjectTaskAssignmentAttention = (
  tx: Pick<Prisma.TransactionClient,
    '$executeRaw' | 'organization' | 'organizationMember' | 'organizationPrincipal'
    | 'productAccountLink' | 'project' | 'projectMember' | 'team' | 'teamMember' | 'userAlert'
  >,
  input: {
    actorUserId: string
    assigneeUserId: string | null
    eventKey: string
    organizationId: string
    projectId: string | null
    taskId: string
    teamId: string | null
  },
) => Promise<void>

export type ProjectTaskAssignError = { error: 'NOT_FOUND' | 'ASSIGNEE_NOT_MEMBER' | 'ASSIGNEE_AGENT_NOT_FOUND' }

export const assignProjectTask = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    organizationId: string
    assigneeUserId?: string | null
    assigneeAgentId?: string | null
    actorContext: AuthorizedActionContext
    prepareAssignmentAttention?: (
      assigneeUserId: string | null,
    ) => Promise<ProjectTaskAssignmentAttention>
    /** Set when an agent assigns; see `TaskActor`. */
    agentId?: string | null
    unattended?: boolean
    /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
    origin?: TaskEventOrigin
  },
  writeBack?: BoardSourceWriteBack,
): Promise<ProjectTaskRecord | ProjectTaskAssignError | BoardSourceWriteBackError> => {
  const teamId = input.actorContext.tenant.teamId
  if (!teamId || input.actorContext.tenant.organizationId !== input.organizationId) return { error: 'NOT_FOUND' }
  const readTask = () => prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId, AND: [taskInTeamWhere(teamId)] },
    select: { id: true, status: true, assigneeAgentId: true, assigneeUserId: true, projectId: true, archivedAt: true },
  })
  const readLink = () => prisma.taskExternalLink.findUnique({
    where: { taskId: input.taskId },
    include: { source: { select: {
      provider: true, organizationId: true, container: true, writeMode: true,
      connection: { select: { externalTenantId: true } },
    } } },
  })
  let existing = await readTask()
  if (!existing || existing.archivedAt) return { error: 'NOT_FOUND' }
  const agentId = input.assigneeAgentId ?? null
  let userId = agentId ? null : input.assigneeUserId ?? null
  let link = await readLink()
  const clearLocalWorker = Boolean(link?.localAgentAssignment && !agentId && !userId)
  let nextAgentId = agentId
  const currentTeamPeople = userId || clearLocalWorker
    ? await listLiveTeamPeopleWithNames(prisma, { organizationId: input.organizationId, teamId,
      ...(input.actorContext.actor.actorType === 'user' ? { userId: input.actorContext.actor.actorId } : {}),
      uoaIdentity: input.actorContext.actionContext.uoaIdentity })
    : []
  const currentTeamUserIds = new Set(currentTeamPeople.map((person) => person.userId))
  if (userId && !currentTeamUserIds.has(userId)) {
    if (clearLocalWorker) userId = null
    else return { error: 'ASSIGNEE_NOT_MEMBER' }
  }
  if (agentId && !(await isAgentAccessibleToActor(prisma, input.actorContext, agentId))) return { error: 'ASSIGNEE_AGENT_NOT_FOUND' }
  if (existing.assigneeUserId === userId && existing.assigneeAgentId === nextAgentId
    && !clearLocalWorker && (!link || !agentId || link.localAgentAssignment)) {
    const task = await prisma.task.findFirst({ where: { id: existing.id }, include: projectTaskInclude })
    return task ? mapProjectTaskWithCount(prisma, task) : { error: 'NOT_FOUND' }
  }
  let assigned = Boolean(userId || nextAgentId)
  const writeBackActor = {
    actorId: input.actorContext.actor.actorType === 'user' ? input.actorContext.actor.actorId : null,
    actorContext: input.actorContext, agentId: input.agentId, unattended: input.unattended, origin: input.origin,
  }

  // Agent work belongs to Nessie, and the provider names the person who answers
  // for it: a human assignee, or a private worker's owner. Clearing local work
  // restores the provider's current projection.
  if (writeBack && link && agentId) {
    const handed = await handProviderIssueToWorkerOwner(prisma, {
      taskId: input.taskId, organizationId: input.organizationId, agentId,
      remoteAssigneeExternalId: link.remoteAssigneeExternalId, source: link.source, actor: writeBackActor,
    }, writeBack)
    if (handed && 'error' in handed) return handed
    // The provider's echo may have re-projected the ticket; the guarded write
    // below compares against what it left.
    if (handed) {
      existing = await readTask()
      link = await readLink()
      if (!existing || existing.archivedAt || !link) return { error: 'NOT_FOUND' }
    }
  }
  if (writeBack && link && !agentId && !clearLocalWorker) {
    const person = currentTeamPeople.find((candidate) => candidate.userId === userId)
    const external = await resolveOutboundAssignee(prisma, {
      organizationId: link.source.organizationId,
      provider: link.source.provider,
      externalTenantKey: externalTenantKeyFor(link.source),
      userId,
      agentId,
      displayName: person?.displayName ?? null,
    })
    if (external !== null && typeof external === 'object') return external
    const outcome = await writeBack.apply({
      taskId: input.taskId,
      change: { assigneeExternalUserId: external },
      actor: writeBackActor,
    })
    if (outcome && 'error' in outcome) return outcome
  }

  const restoredIdentity = clearLocalWorker && link?.remoteAssigneeExternalId
    ? await prisma.boardSourceIdentityLink.findFirst({
        where: {
          organizationId: link.source.organizationId, provider: link.source.provider,
          externalTenantKey: externalTenantKeyFor(link.source), externalUserId: link.remoteAssigneeExternalId,
        },
        select: { userId: true, agentId: true },
      })
    : null
  const preparedAssigneeUserId = userId ?? restoredIdentity?.userId ?? null

  // Provider writes can take longer than the one-use roster receipt lifetime.
  // Refresh the authority read after external work and immediately before the
  // locked mutation; the callback itself performs no network work in the tx.
  const assignmentAttention = input.prepareAssignmentAttention
    ? await input.prepareAssignmentAttention(preparedAssigneeUserId)
    : undefined

  let nextStatus: TaskStatus | undefined = assigned && existing.status === 'inbox' ? 'assigned' : !assigned && existing.status === 'assigned' ? 'inbox' : undefined
  const task = await prisma.$transaction(async (tx) => {
    await lockTicketForWork(tx, input.taskId)
    if (clearLocalWorker && link) {
      const identity = link.remoteAssigneeExternalId ? await tx.boardSourceIdentityLink.findFirst({
        where: {
          organizationId: link.source.organizationId, provider: link.source.provider,
          externalTenantKey: externalTenantKeyFor(link.source), externalUserId: link.remoteAssigneeExternalId,
        },
        select: { userId: true, agentId: true },
      }) : null
      if (identity?.userId !== restoredIdentity?.userId
        || identity?.agentId !== restoredIdentity?.agentId) {
        throw new PreparedLiveTeamPeopleError('binding_changed')
      }
      userId = identity?.userId ?? null
      if (userId && !currentTeamUserIds.has(userId)) userId = null
      nextAgentId = identity?.agentId ?? null
      if (nextAgentId && !await tx.agent.findFirst({
        where: { id: nextAgentId, organizationId: input.organizationId, deletedAt: null },
        select: { id: true },
      })) nextAgentId = null
      assigned = Boolean(userId || nextAgentId)
      nextStatus = assigned && existing.status === 'inbox' ? 'assigned'
        : !assigned && existing.status === 'assigned' ? 'inbox' : undefined
    }
    if (agentId && !(await isAgentAccessibleToActor(tx as PrismaClient, input.actorContext, agentId))) return null
    const { count } = await tx.task.updateMany({
      where: {
        id: input.taskId, organizationId: input.organizationId, status: existing.status,
        archivedAt: null, projectId: existing.projectId,
        AND: [taskInTeamWhere(teamId)],
        assigneeUserId: existing.assigneeUserId, assigneeAgentId: existing.assigneeAgentId,
        ...(link && (agentId || clearLocalWorker) ? { externalLink: {
          id: link.id, remoteAssigneeExternalId: link.remoteAssigneeExternalId,
          localAgentAssignment: link.localAgentAssignment,
        } } : {}),
      },
      data: { assigneeUserId: userId, assigneeAgentId: nextAgentId, ...(nextStatus ? { status: nextStatus } : {}) },
    })
    if (count === 0) return null
    if (link) await tx.taskExternalLink.update({
      where: { id: link.id }, data: { localAgentAssignment: Boolean(agentId) },
    })
    const event = await recordTaskEvent(tx, {
      taskId: input.taskId,
      eventType: assigned ? 'assigned' : 'unassigned',
      payload: {
        ...taskEventAuthorship({ ...input, userId: input.actorContext.actor.actorId,
          ...(clearLocalWorker && link ? { origin: { kind: 'system' } as const } : {}),
        }),
        assigneeUserId: userId,
        assigneeAgentId: nextAgentId,
        ...(link && agentId ? {
          sourceLocalAssignment: true, sourceAssigneeExternalId: link.remoteAssigneeExternalId,
        } : {}),
      },
      scope: { organizationId: input.organizationId, projectId: existing.projectId },
    })
    await applyTicketWorkAssignment(tx, { taskId: input.taskId, assigneeAgentId: clearLocalWorker ? null : nextAgentId,
      by: input.actorContext.actor.actorId })
    await assignmentAttention?.(tx, {
      actorUserId: input.actorContext.actor.actorId, assigneeUserId: userId, eventKey: `task-assigned:${event.id}`,
      organizationId: input.organizationId, projectId: existing.projectId, taskId: existing.id,
      teamId: input.actorContext.tenant.teamId ?? null,
    })
    return tx.task.findFirst({ where: { id: input.taskId }, include: projectTaskInclude })
  })
  return task ? mapProjectTaskWithCount(prisma, task) : { error: 'NOT_FOUND' }
}
