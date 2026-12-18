import type { PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { TICKET_WORK_LIVE_STATUSES, type RunExecuteJobPayload } from '@nessie/schemas'
import { ticketWorkAccessFor } from '@nessie/team-admin/feed-visibility'
import { loadAgentDirectRoom } from '@nessie/team-admin/agent-source-conversation'

import { hearsConversationPlace } from './run-conversation-note.js'
import { cardOfExchange, messageExchangeOf } from './ticket-card-exchange.js'
import type { RunContext } from './types.js'

const QUESTION_MAX_CHARS = 600

/**
 * What a run answering under a ticket work card is told
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering"):
 * the ticket, its work's status and the open question, and how a reply meant
 * for the ticket reaches its work. A run fact after the cached prefix, beside
 * `conversationPlaceFacts`; never part of the person's turn.
 *
 * Only on the DM person's own live turn, read as them (`liveRequester` and
 * the run's live viewer are both the room's person), never on a handoff or a
 * confined run (an email or Clients reply, Sentry triage, untrusted input),
 * and only when the person's message is in the exchange of a card the agent
 * wrote in this conversation, found as the steer writer finds it
 * (`messageExchangeOf`, `cardOfExchange`). The ticket must
 * pass the workspace's two-project rule for that person (`ticketWorkAccessFor`):
 * when it moved to a project they cannot open, the run hears only that.
 * Computed before the run's requested reads open, so the projects it names are
 * recorded among the sources the platform assembled.
 */
export const ticketCardExchangeFacts = async (
  prisma: PrismaClient,
  context: Pick<RunContext, 'agent' | 'channel' | 'run' | 'consumedSources' | 'replyRootMessageId'
    | 'emailTriggerReply' | 'sentryTriageScope'>,
  turn: {
    liveRequester: boolean
    payload: Pick<RunExecuteJobPayload, 'actorContext' | 'messageId'>
    viewer: DisclosureViewer
    handoff: boolean
    admission: { clientsReply: boolean; confined: boolean }
  },
): Promise<string | null> => {
  if (!hearsConversationPlace(context, { isHandoffTurn: turn.handoff, clientsReply: turn.admission.clientsReply,
    confined: turn.admission.confined })) return null
  const person = turn.liveRequester ? turn.payload.actorContext.actor.actorId : null
  if (!person) return null
  if (turn.viewer.kind !== 'user' || turn.viewer.userId !== person) return null
  const message = await prisma.message.findFirst({
    where: { id: turn.payload.messageId, threadId: context.run.threadId },
    select: { rootMessageId: true },
  })
  if (!message) return null
  const exchange = messageExchangeOf({ messageId: turn.payload.messageId, messageRootId: message.rootMessageId,
    runAnchor: context.replyRootMessageId })
  if (exchange.kind !== 'exchange') return null
  const started = await cardOfExchange(prisma, { threadId: context.run.threadId, agentId: context.agent.id,
    rootMessageId: exchange.rootMessageId })
  if (started.kind !== 'card') return null
  const room = await loadAgentDirectRoom(prisma, context.channel.id)
  if (!room || room.agentId !== context.agent.id || room.personUserId !== person) return null
  const work = await prisma.agentTicketWork.findFirst({
    where: {
      id: started.workId, taskId: started.taskId, agentId: context.agent.id, organizationId: room.organizationId,
    },
    select: { status: true, awaitingAnswerAt: true, threadId: true, projectId: true,
      task: { select: { title: true, status: true, projectId: true } } },
  })
  if (!work?.task.projectId) return null
  const access = await ticketWorkAccessFor(prisma, {
    viewer: { organizationId: room.organizationId, teamId: room.teamId, userId: person },
    workProjectId: work.projectId, ticketProjectId: work.task.projectId,
  })
  if (access === 'none') return null
  context.consumedSources.assembled().add({ scopeType: 'project', scopeId: work.projectId })
  if (access === 'work_only') {
    return 'This exchange is under your card for a ticket that has since moved to a project this person cannot '
      + 'open. Say so; pass nothing on to its work and quote nothing of it.'
  }
  context.consumedSources.assembled().add({ scopeType: 'project', scopeId: work.task.projectId })

  const live = (TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)
  // The open question is the agent's comment written at that very instant (`applyTicketWorkAgentComment`).
  const question = live && work.awaitingAnswerAt ? await prisma.taskComment.findFirst({
    where: { taskId: started.taskId, authorAgentId: context.agent.id, deletedAt: null,
      createdAt: work.awaitingAnswerAt },
    select: { body: true },
  }) : null
  const asked = question ? question.body.replace(/\s+/g, ' ').trim().slice(0, QUESTION_MAX_CHARS) : null
  return [
    `This exchange is under your card for the ticket ${JSON.stringify(work.task.title ?? 'Untitled ticket')} `
      + `(taskId=${started.taskId}). The ticket is ${work.task.status}; your work on it is ${work.status}.`,
    ...(asked ? [`Open question, your comment on the ticket: ${JSON.stringify(asked)}`] : []),
    live
      ? 'When the person means their reply for this ticket, as an answer or an instruction, pass it on with '
        + `agent_conversation_send to conversation=${work.threadId}: it forwards their own message as their steer. `
        + 'Decide from what they wrote; a question about the ticket you can answer yourself.'
      : 'That work has ended, so nothing you pass on would reach it: point the person to the ticket.',
  ].join('\n')
}
