import type { Prisma, PrismaClient, TaskStatus } from '@prisma/client'
import { guestReachOf, projectInTeamWhere, reachOf, taskInTeamWhere } from '@nessie/db'
import { parseUserId, type AuthorizedActionContext, type TaskEventOrigin } from '@nessie/schemas'

import { listTicketRecipients } from './live-team-people.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'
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

export type AssignableProjectTaskUser = { id: string; displayName: string | null }

/**
 * Who may own or be assigned a ticket the actor writes. A project guest is one
 * of the people of the projects they are in (docs/plans/2026-12-17-project-guests),
 * so a ticket in `projectId` may go to its guests too; a guest picks only from
 * the people of that project, never from the rest of the team.
 */
export const ticketRecipientsForActor = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, deps?: UoaRosterDeps, projectId?: string | null,
): Promise<Map<string, string | null>> => {
  const { organizationId, teamId } = actor.tenant
  const reach = guestReachOf(actor.tenant)
  if (!reach && !teamId) return new Map()
  const projectPeople = projectId ? await prisma.projectMember.findMany({
    where: { projectId, project: { deletedAt: null, AND: [projectInTeamWhere(reachOf(actor.tenant))] },
      ...(reach ? {} : { user: { guestSetups: { some: { teamId: teamId! } } } }) },
    select: { userId: true },
  }) : []
  if (reach || !teamId) return new Map(projectPeople.map((member) => [member.userId, null]))
  const people = await listTicketRecipients(prisma, {
    organizationId, teamId, uoaIdentity: actor.actionContext.uoaIdentity,
  }, deps)
  const recipients = new Map<string, string | null>(people.map(person => [person.id, person.displayName]))
  for (const guest of projectPeople) if (!recipients.has(guest.userId)) recipients.set(guest.userId, null)
  return recipients
}

export const listAssignableProjectTaskUsers = async (
  prisma: PrismaClient,
  organizationId: string,
  canonicalPeople?: () => Promise<AssignableProjectTaskUser[]>,
): Promise<AssignableProjectTaskUser[]> => {
  const organization = await prisma.organization.findUnique({where:{id:organizationId},select:{externalOrgId:true}})
  if (organization?.externalOrgId) {
    if (!canonicalPeople) throw new Error('UOA_ASSIGNABLE_PEOPLE_REQUIRED')
    return canonicalPeople()
  }
  const members = await prisma.organizationMember.findMany({
    where: { organizationId, deactivatedAt: null },
    select: { user: { select: { id: true, displayName: true } } },
    orderBy: { user: { displayName: 'asc' } },
  })
  return members.map((member) => ({ id: parseUserId(member.user.id), displayName: member.user.displayName }))
}

export type ProjectTaskAssignmentAttention = (
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string
    assigneeUserId: string | null
    eventKey: string
    organizationId: string
    projectId: string | null
    taskId: string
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
    rosterDeps?: UoaRosterDeps
    assignmentAttention?: ProjectTaskAssignmentAttention
    /** Set when an agent assigns; see `TaskActor`. */
    agentId?: string | null
    unattended?: boolean
    /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
    origin?: TaskEventOrigin
  },
  writeBack?: BoardSourceWriteBack,
): Promise<ProjectTaskRecord | ProjectTaskAssignError | BoardSourceWriteBackError> => {
  // A project guest's reach is their projects (`reachOf`); everyone else's is their team.
  const teamId = reachOf(input.actorContext.tenant)
  if (!input.actorContext.tenant.teamId || input.actorContext.tenant.organizationId !== input.organizationId) {
    return { error: 'NOT_FOUND' }
  }
  const readTask = () => prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId, AND: [taskInTeamWhere(teamId)] },
    select: { id: true, status: true, assigneeAgentId: true, assigneeUserId: true, projectId: true, archivedAt: true },
  })
  const readLink = () => prisma.taskExternalLink.findUnique({
    where: { taskId: input.taskId },
    include: { source: { select: {
      provider: true, organizationId: true, connectionId: true, container: true, writeMode: true,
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
  const recipients = userId || clearLocalWorker
    ? await ticketRecipientsForActor(prisma, input.actorContext, input.rosterDeps, existing.projectId) : null
  if (userId && !recipients?.has(userId)) return { error: 'ASSIGNEE_NOT_MEMBER' }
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
  let confirmation: { id: string; inboundFingerprint: string } | undefined
  if (link && !agentId && !clearLocalWorker && !writeBack) {
    return { error: 'SOURCE_UNAVAILABLE', detail: 'The provider connection is unavailable.' }
  }
  if (writeBack && link && !agentId && !clearLocalWorker) {
    const external = await resolveOutboundAssignee(prisma, {
      organizationId: link.source.organizationId,
      provider: link.source.provider,
      externalTenantKey: externalTenantKeyFor(link.source),
      userId,
      agentId,
      displayName: userId ? recipients?.get(userId) ?? null : null,
    })
    if (external !== null && typeof external === 'object') return external
    const outcome = await writeBack.apply({
      taskId: input.taskId,
      change: { assigneeExternalUserId: external },
      actor: writeBackActor,
    })
    if (!outcome) return { error: 'SOURCE_UNAVAILABLE', detail: 'This ticket is no longer linked to its source.' }
    if ('error' in outcome) return outcome
    if (outcome.projection) {
      confirmation = outcome.projection.link
      existing = await readTask()
      if (!existing || existing.archivedAt) return { error: 'NOT_FOUND' }
      if (outcome.projection.remoteAssigneeExternalId !== external) {
        // Keep the provider's projection. The caller did not assign a different
        // person and must not generate a local assignment alert on their behalf.
        const task = await prisma.task.findFirst({ where: { id: existing.id }, include: projectTaskInclude })
        return task ? mapProjectTaskWithCount(prisma, task) : { error: 'NOT_FOUND' }
      }
    }
  }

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
      userId = identity?.userId ?? null
      if (userId && !recipients?.has(userId)) userId = null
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
        ...(confirmation ? { externalLink: confirmation } : {}),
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
      by: input.actorContext.actor.actorId, news: 'post' })
    await input.assignmentAttention?.(tx, {
      actorUserId: input.actorContext.actor.actorId, assigneeUserId: userId, eventKey: `task-assigned:${event.id}`,
      organizationId: input.organizationId, projectId: existing.projectId, taskId: existing.id,
    })
    return tx.task.findFirst({ where: { id: input.taskId }, include: projectTaskInclude })
  })
  return task ? mapProjectTaskWithCount(prisma, task) : { error: 'NOT_FOUND' }
}
