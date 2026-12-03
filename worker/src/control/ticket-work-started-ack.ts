import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import {
  TICKET_WORK_LIVE_STATUSES,
  TICKET_WORK_STARTED_METADATA_KEY,
  type TicketWorkStarted,
  type TicketWorkStartedAckJobPayload,
} from '@nessie/schemas'
import { resolveAgentConversation, resolveTaskHomeBoard } from '@nessie/team-admin'

import { persistScheduledAgentMessage } from './scheduled-message.js'

/**
 * The agent's acknowledgement that ticket work started
 * (docs/standards/ticket-work.md → "Started-work acknowledgement").
 *
 * When a person's own assignment or move starts an agent's ticket work, the
 * pickup queues `ticket-work.started-ack` and this posts one message into
 * that person's conversation with the agent: the shared DM of a team agent,
 * or the home of a private agent when the person is its owner. It is written
 * by code, never by the model, as the agent's own `assistant` message, so the
 * agent's later runs in that conversation read it as something it said; its
 * metadata is the `TicketWorkStarted` card's pointer. The message id is the
 * work id, so a retry or a second job posts nothing twice.
 */

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)
const TITLE_MAX_CHARS = 120

export type TicketWorkStartedAckOutcome = 'posted' | 'already_posted' | 'skipped'

/**
 * What the acknowledgement says, and what the agent later reads it as. The
 * title is ticket data: one line, quoted, and cut short, so it reads as the
 * ticket's name and never as words of the agent's own.
 */
export const ticketWorkStartedText = (input: {
  title: string | null
  externalKey: string | null
  boardName: string | null
  projectName: string
}): string => {
  const line = (input.title ?? '').replace(/\s+/g, ' ').trim()
  const title = line.length > TITLE_MAX_CHARS ? `${line.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : line
  const key = input.externalKey?.trim()
  const ticket = [title ? `"${title}"` : 'an untitled ticket', key ? `(${key})` : null].filter(Boolean).join(' ')
  const place = input.boardName ? `on ${input.boardName} in ${input.projectName}` : `in ${input.projectName}`
  return `Started work on ${ticket} ${place}. I'll post progress in the ticket's work thread.`
}

/**
 * Where the acknowledgement goes, or null when this person has no
 * conversation with this agent to receive it in. A team agent is one anyone in
 * the team may address (`findOrCreateAgentDmChannel` admits the same agents),
 * so its DM with the person is opened if it is not there yet. A private
 * agent's one conversation is its owner's home: only the owner hears from it.
 */
export const ticketWorkRequesterConversation = async (
  tx: Prisma.TransactionClient,
  work: { agentId: string; organizationId: string; projectId: string; startedByUserId: string },
): Promise<{ channelId: string; threadId: string; privateAgent: boolean } | null> => {
  const agent = await tx.agent.findFirst({
    where: { id: work.agentId, organizationId: work.organizationId, deletedAt: null, systemManaged: false },
    select: { agentKind: true, surfacePolicy: true, visibility: true, ownerUserId: true },
  })
  if (!agent) return null
  const privateAgent = agent.visibility === 'private'
  if (privateAgent ? agent.ownerUserId !== work.startedByUserId
    : agent.agentKind !== 'shared' || agent.surfacePolicy !== 'shared' || agent.visibility !== 'team') return null
  const teamId = await projectOwningTeamId(tx, work.projectId)
  if (!teamId) return null
  const home = await resolveAgentConversation(tx, {
    agentId: work.agentId,
    organizationId: work.organizationId,
    onBehalfOfUserId: work.startedByUserId,
    teamId,
  })
  return home ? { ...home, privateAgent } : null
}

export const acknowledgeTicketWorkStarted = (
  prisma: PrismaClient,
  payload: TicketWorkStartedAckJobPayload,
): Promise<TicketWorkStartedAckOutcome> => prisma.$transaction(async (tx): Promise<TicketWorkStartedAckOutcome> => {
  if (await tx.message.findUnique({ where: { id: payload.workId }, select: { id: true } })) return 'already_posted'
  const work = await tx.agentTicketWork.findFirst({
    where: { id: payload.workId, organizationId: payload.organizationId },
    select: { id: true, agentId: true, taskId: true, projectId: true, status: true, startedByUserId: true },
  })
  // Work that already ended before this ran has nothing to acknowledge.
  if (!work?.startedByUserId || !LIVE.has(work.status)) return 'skipped'
  const member = await tx.organizationMember.count({
    where: { organizationId: payload.organizationId, userId: work.startedByUserId },
  })
  if (!member) return 'skipped'
  const target = await ticketWorkRequesterConversation(tx, {
    agentId: work.agentId,
    organizationId: payload.organizationId,
    projectId: work.projectId,
    startedByUserId: work.startedByUserId,
  })
  if (!target) return 'skipped'
  const task = await tx.task.findUnique({
    where: { id: work.taskId },
    select: { title: true, boardId: true, projectId: true, externalLink: { select: { externalKey: true } } },
  })
  const project = await tx.project.findUnique({ where: { id: work.projectId }, select: { name: true } })
  if (!task || !project) return 'skipped'
  const home = await resolveTaskHomeBoard(tx, task)
  const board = home ? await tx.board.findUnique({ where: { id: home.id }, select: { name: true } }) : null
  const started: TicketWorkStarted = { schemaVersion: 1, workId: work.id, taskId: work.taskId }
  await persistScheduledAgentMessage(tx, {
    messageId: work.id,
    agentId: work.agentId,
    channelId: target.channelId,
    threadId: target.threadId,
    organizationId: payload.organizationId,
    message: {
      content: ticketWorkStartedText({
        title: task.title,
        externalKey: task.externalLink?.externalKey ?? null,
        boardName: board?.name ?? null,
        projectName: project.name,
      }),
      // Ticket text is the project's; a private agent's conversation is its own too.
      basis: [
        { scopeType: 'project', scopeId: work.projectId },
        ...(target.privateAgent ? [{ scopeType: 'agent', scopeId: work.agentId }] : []),
      ],
      privateSources: [],
    },
    metadata: { [TICKET_WORK_STARTED_METADATA_KEY]: started },
  })
  return 'posted'
})
