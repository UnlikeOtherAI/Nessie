import type { Prisma, PrismaClient } from '@prisma/client'
import { parseUserId, type AuthorizedActionContext, type TaskEventOrigin } from '@nessie/schemas'

import { isAgentAccessibleToActor } from './access-checks.js'
import { projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { mapProjectTaskWithCount } from './task-attachments.js'
import { taskEventAuthorship } from './task-access.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import { applyTicketWorkAssignment } from './ticket-work-teardown.js'
import { resolveOutboundAssignee, type BoardSourceWriteBack, type BoardSourceWriteBackError } from './board-source-writeback.js'
import { externalTenantKeyFor } from './board-source-identity.js'

export type AssignableProjectTaskUser = { id: string; displayName: string }

export const isOrganizationMember = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
): Promise<boolean> => Boolean(await prisma.organizationMember.findUnique({
  where: { organizationId_userId: { organizationId, userId }, deactivatedAt: null },
  select: { id: true },
}))

export const listAssignableProjectTaskUsers = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<AssignableProjectTaskUser[]> => {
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
    assignmentAttention?: ProjectTaskAssignmentAttention
    /** Set when an agent assigns; see `TaskActor`. */
    agentId?: string | null
    unattended?: boolean
    /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
    origin?: TaskEventOrigin
  },
  writeBack?: BoardSourceWriteBack,
): Promise<ProjectTaskRecord | ProjectTaskAssignError | BoardSourceWriteBackError> => {
  const existing = await prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: { id: true, status: true, assigneeAgentId: true, assigneeUserId: true, projectId: true },
  })
  if (!existing) return { error: 'NOT_FOUND' }
  const agentId = input.assigneeAgentId ?? null
  const userId = agentId ? null : input.assigneeUserId ?? null
  if (userId && !(await isOrganizationMember(prisma, input.organizationId, userId))) return { error: 'ASSIGNEE_NOT_MEMBER' }
  if (agentId && !(await isAgentAccessibleToActor(prisma, input.actorContext, agentId))) return { error: 'ASSIGNEE_AGENT_NOT_FOUND' }
  if (existing.assigneeUserId === userId && existing.assigneeAgentId === agentId) {
    const task = await prisma.task.findFirst({ where: { id: existing.id }, include: projectTaskInclude })
    return task ? mapProjectTaskWithCount(prisma, task) : { error: 'NOT_FOUND' }
  }
  const assigned = Boolean(userId || agentId)

  // On a mirrored task the assignee is the source's, so it is written upstream
  // first — and an assignee nobody has linked to a provider account is refused
  // with the remedy rather than silently assigned only here.
  if (writeBack) {
    const link = await prisma.taskExternalLink.findUnique({
      where: { taskId: input.taskId },
      include: {
        source: {
          select: {
            provider: true,
            organizationId: true,
            container: true,
            connection: { select: { externalTenantId: true } },
          },
        },
      },
    })
    if (link) {
      const person = userId
        ? await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } })
        : null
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
      })
      if (outcome && 'error' in outcome) return outcome
    }
  }

  const nextStatus = assigned && existing.status === 'inbox' ? 'assigned' : !assigned && existing.status === 'assigned' ? 'inbox' : undefined
  const task = await prisma.$transaction(async (tx) => {
    await lockTicketForWork(tx, input.taskId)
    const { count } = await tx.task.updateMany({
      where: { id: input.taskId, organizationId: input.organizationId, status: existing.status },
      data: { assigneeUserId: userId, assigneeAgentId: agentId, ...(nextStatus ? { status: nextStatus } : {}) },
    })
    if (count === 0) return null
    const event = await recordTaskEvent(tx, {
      taskId: input.taskId,
      eventType: assigned ? 'assigned' : 'unassigned',
      payload: {
        ...taskEventAuthorship({ ...input, userId: input.actorContext.actor.actorId }),
        assigneeUserId: userId,
        assigneeAgentId: agentId,
      },
      scope: { organizationId: input.organizationId, projectId: existing.projectId },
    })
    await applyTicketWorkAssignment(tx, { taskId: input.taskId, assigneeAgentId: agentId,
      by: input.actorContext.actor.actorId })
    await input.assignmentAttention?.(tx, {
      actorUserId: input.actorContext.actor.actorId, assigneeUserId: userId, eventKey: `task-assigned:${event.id}`,
      organizationId: input.organizationId, projectId: existing.projectId, taskId: existing.id,
    })
    return tx.task.findFirst({ where: { id: input.taskId }, include: projectTaskInclude })
  })
  return task ? mapProjectTaskWithCount(prisma, task) : { error: 'NOT_FOUND' }
}
