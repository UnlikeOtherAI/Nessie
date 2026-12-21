import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { agentBoundProjectWhere, channelInTeamWhere } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { isAdminRole, type HumanAuthorizationOrigin, type LiveVerificationAuthorityChange, type LiveVerificationProof } from '@nessie/schemas'

import { projectOwningTeamId } from './project-structure.js'
import { findAccessibleTask, type TaskActor } from './task-access.js'
import { hasConnectedDelivery, readTicketVerification } from './ticket-live-verification-state.js'
import { lockTicketForWork } from './ticket-work-lock.js'

type Ticket = NonNullable<Awaited<ReturnType<typeof readTicketVerification>>>
type Tester = NonNullable<LiveVerificationProof['tester']>

export async function canManageLiveVerification(tx: Prisma.TransactionClient, actor: TaskActor) {
  if (!actor.userId || !actor.teamId || actor.origin?.kind !== 'session' || actor.agentId) return false
  const team = await tx.team.findFirst({ where: { id: actor.teamId, project: { organizationId: actor.organizationId },
    systemManaged: false },
    select: { externalTeamId: true, project: { select: { organization: { select: { externalOrgId: true } } } } }
  })
  if (!team) return false
  if (team.project.organization.externalOrgId) {
    if (!team.externalTeamId || !actor.humanAuthorityContext) return false
    const decision = await consumeActorHumanAuthority(tx, actor.humanAuthorityContext)
    return decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      && decision.entitlements.teamIds.includes(actor.teamId)
      && isAdminRole(decision.entitlements.teamRoles[team.externalTeamId])
  }
  return !!await tx.teamMember.count({ where: { teamId: actor.teamId, userId: actor.userId,
    role: { in: ['owner', 'admin'] }, user: { uoaSub: null } } })
}

async function wasTicketWriter(tx: Prisma.TransactionClient, taskId: string, agentId: string) {
  const [assigned, previouslyAssigned, priorMirrorAssignee, work, writer] = await Promise.all([
    tx.task.count({ where: { id: taskId, OR: [{ agentId }, { assigneeAgentId: agentId }] } }),
    historicalAssignee(tx, taskId, 'assigneeAgentId', agentId),
    tx.taskEvent.count({ where: { taskId, eventType: { in: ['assigned', 'unassigned'] },
      payload: { path: ['previousAssigneeAgentId'], equals: agentId } } }),
    tx.agentTicketWork.count({ where: { taskId, agentId } }),
    tx.devTicketWriter.count({ where: { taskId, agentId } }),
  ])
  return assigned + previouslyAssigned + priorMirrorAssignee + work + writer > 0
}

async function needsLegacyWriterDeclaration(tx: Prisma.TransactionClient, taskId: string) {
  const [row] = await tx.$queryRaw<{ missing: boolean }[]>`
    WITH creation AS (
      SELECT payload FROM task_events WHERE task_id = ${taskId}::uuid AND event_type = 'created'
    )
    SELECT NOT EXISTS (
      SELECT 1 FROM creation WHERE payload ? 'assigneeAgentId' OR payload->>'assigneeUserId' IS NOT NULL
    ) AND (
      EXISTS (SELECT 1 FROM creation WHERE payload #>> '{origin,kind}' = 'source')
      OR EXISTS (SELECT 1 FROM task_external_links WHERE task_id = ${taskId}::uuid)
    ) AS missing`
  return row?.missing === true
}

function historicalAssignee(tx: Prisma.TransactionClient, taskId: string,
  field: 'assigneeUserId' | 'assigneeAgentId', id: string) {
  return tx.taskEvent.count({ where: { taskId, eventType: { in: ['created', 'assigned'] },
    payload: { path: [field], equals: id } } })
}

async function isProjectTestingAgent(tx: Prisma.TransactionClient, ticket: Ticket, teamId: string, agentId: string) {
  return !!await tx.agent.count({ where: { id: agentId, organizationId: ticket.organizationId,
    visibility: 'team', deletedAt: null, agentKind: 'shared', OR: [{ teamId }, { teamId: null }] } })
    && !!await tx.project.count({
      where: { id: ticket.projectId, archivedAt: null, AND: [agentBoundProjectWhere(agentId, teamId)] }
    })
}

export async function canRecordLiveVerification(
  tx: Prisma.TransactionClient, ticket: Ticket, teamId: string, tester: Tester
) {
  if (tester.kind === 'user') {
    return !await tx.task.count({ where: { id: ticket.id, assigneeUserId: tester.userId } })
      && !await historicalAssignee(tx, ticket.id, 'assigneeUserId', tester.userId)
      && !await tx.agentTicketWork.count({ where: { taskId: ticket.id, startedByUserId: tester.userId } })
  }
  const grant = ticket.authority?.tester
  return grant?.agentId === tester.agentId && grant.writerAgentId !== tester.agentId
    && (!!grant.writerAgentId || !await needsLegacyWriterDeclaration(tx, ticket.id))
    && await isProjectTestingAgent(tx, ticket, teamId, tester.agentId)
    && !await wasTicketWriter(tx, ticket.id, tester.agentId)
    && !!await tx.run.count({ where: { id: tester.runId, agentId: tester.agentId,
      thread: { channel: { projectId: ticket.projectId, organizationId: ticket.organizationId,
        archivedAt: null, deletedAt: null, AND: [channelInTeamWhere(teamId, null)],
        agentBindings: { some: { agentId: tester.agentId } } } } } })
}

export async function changeTicketLiveVerificationAuthority(prisma: PrismaClient, actor: TaskActor,
  taskId: string, change: LiveVerificationAuthorityChange, wakeOrigin?: HumanAuthorizationOrigin) {
  const { userId, teamId } = actor
  if (!userId || !teamId || actor.origin?.kind !== 'session' || actor.agentId) return 'forbidden'
  return prisma.$transaction(async tx => {
    await lockTicketForWork(tx, taskId)
    const task = await findAccessibleTask(tx, actor, taskId)
    const ticket = task && await readTicketVerification(tx, taskId)
    if (!ticket || ticket.archivedAt || ticket.status === 'done' || ticket.organizationId !== actor.organizationId
      || await projectOwningTeamId(tx, ticket.projectId) !== teamId) return 'not_available'
    if (!await canManageLiveVerification(tx, actor)) return 'forbidden'
    const authority = ticket.authority ?? { projectId: ticket.projectId }
    const recordedAt = new Date().toISOString()
    if (change.action === 'record_merge') {
      if (await hasConnectedDelivery(tx, taskId, ticket.projectId)) return 'host_confirmation_required'
      const { mergedSha, pullRequestUrl } = change
      if (!ticket.target?.forgejoRepository || !pullRequestUrl.toLowerCase().startsWith(
        ticket.target.forgejoRepository.toLowerCase() + '/pulls/',
      )) return 'repository_invalid'
      if (authority.merge?.mergedSha === mergedSha && authority.merge.pullRequestUrl === pullRequestUrl) return 'saved'
      if (authority.merge?.pullRequestUrl.toLowerCase() === pullRequestUrl.toLowerCase()) return 'replacement_required'
      authority.merge = { id: randomUUID(), mergedSha, pullRequestUrl, recordedByUserId: userId, recordedAt,
        hostConfirmation: 'not_confirmed' }
    } else if (change.action === 'assign_tester') {
      const { agentId, writerAgentId } = change
      if (agentId === writerAgentId || !await isProjectTestingAgent(tx, ticket, teamId, agentId)
        || await wasTicketWriter(tx, taskId, agentId)) return 'tester_invalid'
      if (writerAgentId && !await isProjectTestingAgent(tx, ticket, teamId, writerAgentId)) return 'tester_invalid'
      if (!writerAgentId && await needsLegacyWriterDeclaration(tx, taskId)) return 'tester_invalid'
      if (authority.tester?.agentId === agentId && authority.tester.writerAgentId === writerAgentId) return 'saved'
      authority.tester = { agentId, writerAgentId, assignedByUserId: userId, assignedAt: recordedAt }
    } else {
      if (!authority.tester) return 'saved'
      delete authority.tester
    }
    if (wakeOrigin?.organizationId === actor.organizationId
      && wakeOrigin.teamId === teamId && wakeOrigin.userId === userId) {
      authority.wakeOrigin = wakeOrigin
    }
    await tx.task.update({ where: { id: taskId }, data: { liveVerificationAuthority: authority } })
    const publicAuthority = { ...authority }
    delete publicAuthority.wakeOrigin
    await tx.taskEvent.create({ data: { taskId, eventType: 'live_verification_authority_changed',
      payload: { action: change.action, by: userId, origin: { kind: 'session' }, authority: publicAuthority } } })
    return 'saved'
  })
}
