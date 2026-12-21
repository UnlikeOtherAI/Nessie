import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import {
  ColumnEnteredTaskEventPayloadSchema, ScheduledTriggerLaunchOriginSchema, TaskEventAuthorshipSchema,
  type AuthorizedActionContext, type TriggerTicketDispatchJobPayload,
} from '@nessie/schemas'
import {
  canModifyProject, dispatchWorkflowSignal, findAccessibleTask, isWorkflowAdmin, resolveTaskHomeBoard,
  workflowSignalTarget, workflowViewer, type WorkflowSignal,
} from '@nessie/team-admin'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../run/human-authority.js'

/** A task event conveys a fact, never an identity or permission to use tools.
 * Delayed delivery must not turn an old assignment or movement into new work. */
export async function dispatchWorkflowTicketEvent(prisma: PrismaClient, job: TriggerTicketDispatchJobPayload,
  humanAuthorityAdmission?: HumanAuthorityAdmission) {
  const { organizationId, taskEventId: deliveryId } = job
  const event = await prisma.taskEvent.findUnique({ where: { id: deliveryId }, select: {
    eventType: true, createdAt: true, payload: true, task: { select: {
      id: true, organizationId: true, archivedAt: true, projectId: true, boardId: true,
      assignmentEventId: true, columnEventId: true, assigneeAgentId: true, assigneeUserId: true,
      typeId: true, labels: { select: { labelId: true } },
      assigneeAgent: { select: { role: true, deletedAt: true } },
      project: { select: { teamId: true, archivedAt: true, deletedAt: true } },
    } },
  } })
  if (!event || event.task.organizationId !== organizationId) return
  const author = TaskEventAuthorshipSchema.safeParse(event.payload)
  if (!author.success || author.data.origin.kind !== 'session' ||
    (event.payload as { workflowInitiated?: boolean } | null)?.workflowInitiated) return
  const { task, eventType, createdAt: occurredAt } = event
  const { projectId, project, id: ticketId, assigneeAgentId, assigneeUserId } = task
  if (!project?.teamId || project.archivedAt || project.deletedAt || !projectId || task.archivedAt) return
  const teamId = project.teamId
  const board = await resolveTaskHomeBoard(prisma, task)
  if (!board || board.organizationId !== organizationId) return
  const facts = { ticketId, boardId: board.id, projectId, ticketType: task.typeId ?? undefined,
    labels: task.labels.map(label => label.labelId) }
  const triggers: WorkflowSignal['trigger'][] = []
  if (eventType === 'created') triggers.push({ kind: 'ticket_created' })
  if (['created', 'assigned'].includes(eventType) && task.assignmentEventId === deliveryId &&
    (assigneeAgentId || assigneeUserId) && !task.assigneeAgent?.deletedAt) {
    triggers.push({ kind: 'ticket_assigned', ...(assigneeAgentId ? { agentId: assigneeAgentId } : {}),
      ...(assigneeUserId ? { userId: assigneeUserId } : {}),
      ...(task.assigneeAgent ? { role: task.assigneeAgent.role } : {}) })
  }
  if (eventType === 'column_entered' && task.columnEventId === deliveryId) {
    const move = ColumnEnteredTaskEventPayloadSchema.safeParse(event.payload)
    if (move.success && await prisma.boardColumn.count({ where: { id: move.data.toColumnId, boardId: board.id,
      sourceStateRetired: false } })) triggers.push({ kind: 'board_column_entered', columnId: move.data.toColumnId })
  }
  for (const trigger of triggers) {
    const signal = { trigger, deliveryId, facts, occurredAt }
    await deliverAuthorizedSignal(prisma, organizationId, teamId, signal, humanAuthorityAdmission)
  }
}

export async function prepareWorkflowSignal(prisma: PrismaClient, organizationId: string, teamId: string,
  signal: WorkflowSignal, humanAuthorityAdmission?: HumanAuthorityAdmission) {
  const { deliveryId, facts: { ticketId, projectId } } = signal
  const installation = await workflowSignalTarget(prisma, organizationId, teamId, signal)
  if (!installation?.grantId) {
    const inactive = await workflowSignalTarget(prisma, organizationId, teamId, signal, true)
    if (inactive && !inactive.grantId && !inactive.revokedAt)
      await prisma.workflowInstallationV2.updateMany({ where: { id: inactive.id, grantId: null,
        revokedAt: null, healthIssue: null }, data: { healthIssue: 'reauthorize' } })
    return null
  }
  const lapse = async () => {
    await prisma.workflowInstallationV2.updateMany({ where: { id: installation.id, grantId: installation.grantId,
      revokedAt: null, healthIssue: null }, data: { healthIssue: 'reauthorize' } })
    return null
  }
  const origin = ScheduledTriggerLaunchOriginSchema.safeParse(installation.grantOrigin)
  if (!origin.success || origin.data.userId !== installation.responsibleActorId ||
    origin.data.teamId !== teamId || origin.data.organizationId !== organizationId) return lapse()
  const proof = origin.data
  const actor: AuthorizedActionContext = {
    actor: { actorId: proof.userId, actorType: 'user' },
    tenant: { organizationId: proof.organizationId, teamId: proof.teamId },
    actionContext: { requestId: deliveryId, effectiveUserId: proof.userId,
      teamId: proof.teamId, uoaIdentity: proof.uoaIdentity },
  }
  // Roles come exclusively from current admission, never a saved role.
  try {
    const admission = await createWorkerHumanAuthority({ prisma, humanAuthorityAdmission }, actor)()
    if (admission.status === 'allowed' && admission.entitlements.kind !== 'uoa') {
      const member = await prisma.organizationMember.findFirst({
        where: { organizationId, userId: proof.userId, deactivatedAt: null, organization: { externalOrgId: null } },
        select: { role: true },
      })
      actor.actor.roles = member?.role ? [member.role] : []
    }
  } catch (e) {
    if (e instanceof HumanAuthorityDeferredError && e.authorityStatus === 'denied') return lapse()
    throw e
  }
  if (!isWorkflowAdmin(actor)
    || ticketId && !await findAccessibleTask(prisma, workflowViewer(actor), ticketId)) return lapse()
  if (projectId && !await canModifyProject(prisma, workflowViewer(actor), projectId)) return lapse()
  return { actor, grantId: installation.grantId }
}

export async function deliverAuthorizedSignal(prisma: PrismaClient, organizationId: string, teamId: string,
  signal: WorkflowSignal, humanAuthorityAdmission?: HumanAuthorityAdmission) {
  const authority = await prepareWorkflowSignal(prisma, organizationId, teamId, signal, humanAuthorityAdmission)
  if (!authority) return null
  return dispatchWorkflowSignal(prisma, authority.actor, authority.grantId, signal)
}
