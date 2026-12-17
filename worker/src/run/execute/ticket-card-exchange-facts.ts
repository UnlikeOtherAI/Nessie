import type { PrismaClient } from '@prisma/client'
import { readTicketWorkStarted, TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'
import { isProjectAccessibleToUser } from '@nessie/team-admin'
import { loadAgentDirectRoom } from '@nessie/team-admin/agent-source-conversation'

import type { RunContext } from './types.js'

const QUESTION_MAX_CHARS = 600

/**
 * What a run answering under a ticket work card is told
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering"):
 * the ticket, its work's status and the open question, and how a reply meant
 * for the ticket reaches its work. A run fact after the cached prefix, beside
 * `conversationPlaceFacts`; never part of the person's turn.
 *
 * Only in the agent's one-person DM, under a card the agent wrote in this
 * conversation, for its DM person while they may open the project now. The
 * ticket's words carry the project's scope, recorded among the run's consumed
 * sources before they are used.
 */
export const ticketCardExchangeFacts = async (
  prisma: PrismaClient,
  context: Pick<RunContext, 'agent' | 'channel' | 'run' | 'consumedSources' | 'replyRootMessageId'>,
): Promise<string | null> => {
  if (!context.replyRootMessageId) return null
  const card = await prisma.message.findFirst({
    where: { id: context.replyRootMessageId, threadId: context.run.threadId, role: 'assistant', agentId: context.agent.id },
    select: { metadata: true },
  })
  const started = readTicketWorkStarted(card?.metadata)
  if (!started) return null
  const room = await loadAgentDirectRoom(prisma, context.channel.id)
  if (!room || room.agentId !== context.agent.id) return null
  const work = await prisma.agentTicketWork.findFirst({
    where: { id: started.workId, taskId: started.taskId, agentId: context.agent.id, organizationId: room.organizationId },
    select: { status: true, awaitingAnswerAt: true, threadId: true, projectId: true,
      task: { select: { title: true, status: true } } },
  })
  if (!work || !await isProjectAccessibleToUser(prisma,
    { isOrganizationAdmin: false, organizationId: room.organizationId, teamId: room.teamId, userId: room.personUserId },
    work.projectId)) return null
  context.consumedSources.add({ scopeType: 'project', scopeId: work.projectId })

  const live = (TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)
  const question = live && work.awaitingAnswerAt ? await prisma.taskComment.findFirst({
    where: { taskId: started.taskId, authorAgentId: context.agent.id, deletedAt: null,
      createdAt: { lte: work.awaitingAnswerAt } },
    orderBy: { createdAt: 'desc' },
    select: { body: true },
  }) : null
  const asked = question ? question.body.replace(/\s+/g, ' ').trim().slice(0, QUESTION_MAX_CHARS) : null
  return [
    `This exchange is under your card for the ticket ${JSON.stringify(work.task.title ?? 'Untitled ticket')} `
      + `(taskId=${started.taskId}). The ticket is ${work.task.status}; your work on it is ${work.status}.`,
    ...(asked ? [`Open question, your latest comment on the ticket: ${JSON.stringify(asked)}`] : []),
    live
      ? 'When the person means their reply for this ticket, as an answer or an instruction, pass it on with '
        + `agent_conversation_send to conversation=${work.threadId}: it forwards their own message as their steer. `
        + 'Decide from what they wrote; a question about the ticket you can answer yourself.'
      : 'That work has ended, so nothing you pass on would reach it: point the person to the ticket.',
  ].join('\n')
}
