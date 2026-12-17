import { Prisma } from '@prisma/client'
import { publishMessageEnvelope } from '@nessie/runtime'
import {
  isPersonAuthoredMessageMetadata, readTicketWorkStarted, TICKET_WORK_LIVE_STATUSES, TICKET_WORK_STEER_METADATA_KEY,
  TICKET_WORK_STEER_WORK_ID_METADATA_KEY, TicketChangedStoredConfigSchema, ticketWorkThreadMessageOutcome,
  type TicketWorkThreadMessageOutcome,
} from '@nessie/schemas'
import { canActorEditProjectBoards, enqueueTicketWorkThreadMessage, findTicketWorkThread } from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId } from './access.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'

/**
 * The one writer for a person's steer into a ticket's workspace from a run
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering"),
 * used by `agent_conversation_send` and `send_message`.
 *
 * The model chooses whether and where, never the words: the post is the
 * person's own message that started this turn, word for word, written as a
 * plain user message by them, as posting in the work thread does, stamped as a
 * steer that names the work record it is for. It is never an agent message and
 * carries no run lineage: the run's private sources on it would hide the
 * answer from the ticket's own run. So it is written only when:
 *
 * - this is the person's own live turn, started by one message they typed in a
 *   composer, with no restricted basis or private source of its own;
 * - they can edit the ticket's board now (`canActorEditProjectBoards`);
 * - inside a card's exchange, the workspace is that card's work's;
 * - the work it names is the thread's live one and its trigger follows thread
 *   messages (`ticketWorkThreadMessageOutcome`), checked again when the steer
 *   is dispatched.
 *
 * Anything else is refused with the reason and the ticket to point to.
 */

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)

export type TicketSteerOutcome =
  | { kind: 'forwarded'; messageId: string; workId: string; taskId: string; attachmentsLeftOut: boolean }
  | { kind: 'refused'; reason: string; taskId: string | null }

const refused = (reason: string, taskId: string | null = null): TicketSteerOutcome => ({ kind: 'refused', reason, taskId })

const WAKE_REFUSALS: Record<Exclude<TicketWorkThreadMessageOutcome, 'wakes'>, string> = {
  work_ended: 'That ticket\'s work has ended, so a message there would wake nothing.',
  trigger_disabled: 'The trigger that works that ticket is off, so a message there would wake nothing.',
  config_invalid: 'The trigger that works that ticket can no longer be read, so a message there would wake nothing.',
  not_followed: 'The trigger that works that ticket does not follow messages, so a message there would wake nothing.',
}

/** The person's message that started this turn, if it is one they typed and that carries nothing restricted. */
const ownTypedMessage = async (context: BuiltinToolRuntimeContext, userId: string) => {
  if (context.run.interactive !== true || (context.run.batchMessageIds?.length ?? 1) !== 1) return null
  const run = await context.prisma.run.findFirst({
    where: { id: context.run.id, status: 'running', cancelRequestedAt: null, triggerMessageId: context.run.messageId },
    select: { threadId: true, replyRootMessageId: true },
  })
  if (!run) return null
  const message = await context.prisma.message.findFirst({
    where: { id: context.run.messageId, threadId: run.threadId, role: 'user', userId, deletedAt: null },
    select: { content: true, metadata: true, _count: { select: { basisScopes: true, disclosureSources: true } } },
  })
  if (!message || !isPersonAuthoredMessageMetadata(message.metadata)) return null
  if (message._count.basisScopes > 0 || message._count.disclosureSources > 0) return 'restricted' as const
  // `Attachment.messageId` is an app-enforced pointer, not a relation.
  const attachments = await context.prisma.attachment.count({ where: { messageId: context.run.messageId } })
  return { content: message.content.trim(), attachments, replyRootMessageId: run.replyRootMessageId }
}

/** The card this turn answers under, when its exchange is a ticket work card. */
const cardWorkId = async (context: BuiltinToolRuntimeContext, rootMessageId: string | null): Promise<string | null> => {
  if (!rootMessageId) return null
  const root = await context.prisma.message.findFirst({
    where: { id: rootMessageId, threadId: context.run.threadId, role: 'assistant', agentId: context.agentId },
    select: { metadata: true },
  })
  return readTicketWorkStarted(root?.metadata)?.workId ?? null
}

export const forwardTicketSteer = async (
  context: BuiltinToolRuntimeContext,
  input: { workspaceThreadId: string; proposedWords?: string },
): Promise<TicketSteerOutcome> => {
  const workspace = await findTicketWorkThread(context.prisma, input.workspaceThreadId)
  if (!workspace || workspace.organizationId !== context.channel.organizationId) {
    return refused('That conversation is not a ticket\'s work thread.')
  }
  const userId = resolveEffectiveUserId(context)
  if (!userId) return refused('Only the person you are talking to can answer a ticket, on their own turn.', workspace.taskId)
  const own = await ownTypedMessage(context, userId)
  if (!own) {
    return refused('Only the message the person just typed to you can go to a ticket, word for word. '
      + 'Ask them to write on the ticket.', workspace.taskId)
  }
  if (own === 'restricted') {
    return refused('Their message carries restricted content, so it cannot be passed on. Ask them to write on the ticket.',
      workspace.taskId)
  }
  if (input.proposedWords !== undefined && input.proposedWords.trim() !== own.content) {
    return refused('Only the person\'s own message goes to a ticket, word for word, never your words. '
      + 'Pass on exactly what they wrote, or ask them to write on the ticket.', workspace.taskId)
  }
  const cardWork = await cardWorkId(context, own.replyRootMessageId)
  const work = await context.prisma.agentTicketWork.findFirst({
    where: { threadId: input.workspaceThreadId, ...(cardWork ? { id: cardWork } : { status: { in: [...LIVE] } }) },
    orderBy: { startedAt: 'desc' },
    select: { id: true, status: true, taskId: true, projectId: true,
      trigger: { select: { enabled: true, status: true, config: true } } },
  })
  if (cardWork && !work) {
    return refused('You are answering under one ticket\'s card: only that ticket\'s work can take this answer.',
      workspace.taskId)
  }
  if (!work) return refused(WAKE_REFUSALS.work_ended, workspace.taskId)
  if (!await canActorEditProjectBoards(context.prisma, context.actorContext, work.projectId)) {
    return refused('Only people who can edit this ticket\'s board can steer its work. Ask them to comment on the ticket.',
      work.taskId)
  }
  const config = TicketChangedStoredConfigSchema.safeParse(work.trigger?.config)
  const wakes = ticketWorkThreadMessageOutcome({
    workStatus: work.status,
    trigger: work.trigger ?? { enabled: false, status: 'deleted' },
    followKinds: config.success ? config.data.follow.kinds : null,
  })
  if (wakes !== 'wakes') return refused(WAKE_REFUSALS[wakes], work.taskId)

  const clientMessageId = `ticket-steer:${context.run.id}:${work.id}`
  const written = await context.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientMessageId}, 0))`
    const existing = await tx.message.findFirst({ where: { threadId: input.workspaceThreadId, clientMessageId },
      select: { id: true } })
    if (existing) return { messageId: existing.id, replayed: true }
    // The work is still the thread's live one when the steer commits; dispatch asks again.
    const [live] = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
      SELECT status FROM agent_ticket_work WHERE id = ${work.id}::uuid FOR SHARE`)
    if (!live || !LIVE.has(live.status)) return null
    const created = await tx.message.create({
      data: { threadId: input.workspaceThreadId, role: 'user', userId, content: own.content, clientMessageId,
        metadata: { [TICKET_WORK_STEER_METADATA_KEY]: true, [TICKET_WORK_STEER_WORK_ID_METADATA_KEY]: work.id } },
      select: { id: true },
    })
    await enqueueTicketWorkThreadMessage(tx, { organizationId: workspace.organizationId, messageId: created.id })
    return { messageId: created.id, replayed: false }
  })
  if (!written) return refused(WAKE_REFUSALS.work_ended, work.taskId)
  if (!written.replayed) {
    const channel = await context.prisma.thread.findUniqueOrThrow({ where: { id: input.workspaceThreadId },
      select: { channel: { select: { id: true, organizationId: true, systemChannelType: true } } } })
    await publishMessageEnvelope(context.realtimeTransport, buildRealtimeScopesForChannel({
      channelId: channel.channel.id, organizationId: channel.channel.organizationId,
      systemChannelType: channel.channel.systemChannelType,
    }), {
      channelId: channel.channel.id, threadId: input.workspaceThreadId,
      message: { id: written.messageId, content: own.content, role: 'user', userId },
    }, { idempotencyKey: clientMessageId }).catch(() => {
      // Committed with its dispatch job; a lost live announcement is read back on the next load.
    })
  }
  return { kind: 'forwarded', messageId: written.messageId, workId: work.id, taskId: work.taskId,
    attachmentsLeftOut: own.attachments > 0 }
}

/** What the tool says happened, in words the model can relay. */
export const ticketSteerOutput = (outcome: TicketSteerOutcome): string => {
  const ticket = outcome.taskId ? ` The ticket is ${outcome.taskId}; point the person there.` : ''
  if (outcome.kind === 'refused') return `Nothing was sent. ${outcome.reason}${ticket}`
  return 'Passed the person\'s message on to that ticket\'s work, word for word, as their steer; it wakes the work.'
    + (outcome.attachmentsLeftOut ? ' Their attachments were not carried: they can add them on the ticket.' : '')
    + ticket
}
