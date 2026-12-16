import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { agentBoundProjectWhere, channelInTeamWhere } from '@nessie/db'
import type { LiveVerificationAuthorityChange, LiveVerificationProof } from '@nessie/schemas'

import { projectOwningTeamId } from './project-structure.js'
import { findAccessibleTask, type TaskActor } from './task-access.js'
import { readTicketVerification } from './ticket-live-verification-state.js'
import { lockTicketForWork } from './ticket-work-lock.js'

type Ticket = NonNullable<Awaited<ReturnType<typeof readTicketVerification>>>
type Tester = NonNullable<LiveVerificationProof['tester']>

async function wasTicketWriter(tx: Prisma.TransactionClient, taskId: string, agentId: string) {
  const [assigned, previouslyAssigned, work, writer] = await Promise.all([
    tx.task.count({ where: { id: taskId, OR: [{ agentId }, { assigneeAgentId: agentId }] } }),
    tx.taskEvent.count({ where: { taskId, eventType: 'assigned', payload: { path: ['assigneeAgentId'], equals: agentId } } }),
    tx.agentTicketWork.count({ where: { taskId, agentId } }),
    tx.devTicketWriter.count({ where: { taskId, agentId } }),
  ])
  return assigned + previouslyAssigned + work + writer > 0
}

async function isProjectTestingAgent(tx: Prisma.TransactionClient, ticket: Ticket, teamId: string, agentId: string) {
  return !!await tx.agent.count({ where: { id: agentId, organizationId: ticket.organizationId,
    visibility: 'team', deletedAt: null, agentKind: 'shared', OR: [{ teamId }, { teamId: null }] } })
    && !!await tx.project.count({ where: { id: ticket.projectId, archivedAt: null, AND: [agentBoundProjectWhere(agentId, teamId)] } })
}

export async function canRecordLiveVerification(tx: Prisma.TransactionClient, ticket: Ticket, teamId: string, tester: Tester) {
  if (tester.kind === 'user') {
    return !await tx.agentTicketWork.count({ where: { taskId: ticket.id, startedByUserId: tester.userId } })
  }
  const grant = ticket.authority?.tester
  return grant?.agentId === tester.agentId && grant.writerAgentId !== tester.agentId
    && await isProjectTestingAgent(tx, ticket, teamId, tester.agentId)
    && !await wasTicketWriter(tx, ticket.id, tester.agentId)
    && !!await tx.run.count({ where: { id: tester.runId, agentId: tester.agentId,
      thread: { channel: { projectId: ticket.projectId, organizationId: ticket.organizationId,
        archivedAt: null, deletedAt: null, AND: [channelInTeamWhere(teamId)],
        agentBindings: { some: { agentId: tester.agentId } } } } } })
}

export async function changeTicketLiveVerificationAuthority(prisma: PrismaClient, actor: TaskActor,
  taskId: string, change: LiveVerificationAuthorityChange) {
  const { userId, teamId } = actor
  if (!userId || !teamId || actor.origin?.kind !== 'session' || !actor.isOrganizationAdmin || actor.agentId) return 'forbidden'
  return prisma.$transaction(async tx => {
    await lockTicketForWork(tx, taskId)
    const task = await findAccessibleTask(tx, actor, taskId)
    const ticket = task && await readTicketVerification(tx, taskId)
    if (!ticket || ticket.archivedAt || ticket.status === 'done' || ticket.organizationId !== actor.organizationId
      || await projectOwningTeamId(tx, ticket.projectId) !== teamId) return 'not_available'
    const authority = ticket.authority ?? { projectId: ticket.projectId }
    const recordedAt = new Date().toISOString()
    if (change.action === 'record_merge') {
      const { mergedSha, pullRequestUrl } = change
      if (authority.merge?.mergedSha === mergedSha && authority.merge.pullRequestUrl === pullRequestUrl) return 'saved'
      authority.merge = { id: randomUUID(), mergedSha, pullRequestUrl, recordedByUserId: userId, recordedAt }
    } else if (change.action === 'assign_tester') {
      const { agentId, writerAgentId } = change
      if (agentId === writerAgentId || !await isProjectTestingAgent(tx, ticket, teamId, agentId)
        || await wasTicketWriter(tx, taskId, agentId)) return 'tester_invalid'
      if (writerAgentId && !await isProjectTestingAgent(tx, ticket, teamId, writerAgentId)) return 'tester_invalid'
      if (authority.tester?.agentId === agentId && authority.tester.writerAgentId === writerAgentId) return 'saved'
      authority.tester = { agentId, writerAgentId, assignedByUserId: userId, assignedAt: recordedAt }
    } else {
      if (!authority.tester) return 'saved'
      delete authority.tester
    }
    await tx.task.update({ where: { id: taskId }, data: { liveVerificationAuthority: authority } })
    await tx.taskEvent.create({ data: { taskId, eventType: 'live_verification_authority_changed',
      payload: { action: change.action, by: userId, origin: { kind: 'session' }, authority } } })
    return 'saved'
  })
}
