import { Prisma } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import { isJsonRecord, publishMessageEnvelope } from '@nessie/runtime'
import {
  TICKET_WORK_LIVE_STATUSES, TICKET_WORK_STEER_METADATA_KEY, TICKET_WORK_STEER_WORK_ID_METADATA_KEY,
  TicketChangedStoredConfigSchema, ticketWorkThreadMessageOutcome, type TicketWorkThreadMessageOutcome,
} from '@nessie/schemas'
import {
  canActorEditProjectBoards, enqueueTicketWorkThreadMessage, findTicketWorkThread,
} from '@nessie/team-admin'
import { ticketWorkspaceAdmissionWhere } from '@nessie/team-admin/feed-visibility'
import { lockTicketWorkCard } from '@nessie/team-admin/ticket-work-conversation'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { cardOfExchange, messageExchangeOf } from '../execute/ticket-card-exchange.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'
import { personsOwnChatTurn } from './own-chat-turn.js'
import { againstRunRead, personsOwnTypedTurn, type OwnTypedTurn } from './ticket-steer-turn.js'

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
 * - they may open the workspace by its own admission
 *   (`ticketWorkspaceAdmissionWhere`) in a live room, asked before any ticket
 *   is named back;
 * - this is their own live chat turn (`personsOwnChatTurn`, the rule the move
 *   tool reads too): the run's lineage leads to that message's own
 *   `conversation_message` delivery by them, through Restarts they pressed,
 *   and every message of the turn is their own, one a connected app sent for
 *   them included;
 * - the turn holds exactly one message they typed (`personsOwnTypedTurn`):
 *   drained, batched and steered messages and taken thought steers of every
 *   run of the turn all count; the message carries no restricted basis or
 *   private source and does not share an email;
 * - it is in an exchange the run agrees with — the anchor the run resolved in
 *   memory, which a stored anchor must not contradict — and inside a card's
 *   exchange the workspace is that card's work's (`messageExchangeOf`,
 *   `cardOfExchange`, shared with the run's facts);
 * - they can edit the ticket's board now (`canActorEditProjectBoards`);
 * - the work it names is the thread's live one and its trigger follows thread
 *   messages (`ticketWorkThreadMessageOutcome`), checked again when the steer
 *   is dispatched;
 * - the message reads as the run's transcript holds it (`personsOwnTypedTurn`),
 *   and, locked as the steer is written, is not deleted and still does; a run
 *   that holds no record of those words is refused as unknown, not as edited;
 * - it holds words: a message with none (attachments alone, or blank after an edit) has nothing to pass on.
 *
 * The steer's receipt is keyed by the message and the workspace and read right
 * after the turn is found to be the person's own, so a retry, a restarted turn
 * or a second tool call by the same person answers with the work the first one
 * reached and writes nothing; if the message was edited since, nothing more is
 * sent and the correction belongs on the ticket. A call racing the first finds
 * its receipt under the lock and is answered the same way. Anything else is
 * refused with its own reason, and the ticket to point to once the person may
 * see it.
 *
 * Every steer written is audited as `ticket.work_steered`, as the person's,
 * naming the credential of the connected app whose message asked. The row is
 * written once the steer has committed, as `emitAuditEvent` writes its own: the
 * organisation's audit lock is never waited for with the work's row held, which
 * a teardown ending several works takes the other way round. A repeat writes
 * nothing, so it is not audited again.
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

/** Every way a turn is refused, one per `OwnTypedTurn` kind and per outcome of the locked write. */
const REFUSALS = {
  not_own: 'Only a message the person typed to you on their own turn can go to a ticket, word for word. '
    + 'Ask them to write on the ticket.',
  wrote_again: 'The person wrote to you more than once in this turn, so which of their messages to pass on cannot '
    + 'be told. Ask them to send the words to pass on again as one message, or point them to the ticket.',
  restricted: 'Their message carries restricted content, so it cannot be passed on. Ask them to write on the ticket.',
  edited: 'An earlier version of their message was already passed on to that ticket, and nothing more was sent. '
    + 'Their correction belongs on the ticket: point them there.',
  changed_meanwhile: 'Their message was edited or deleted after you read it, so nothing was sent. '
    + 'Ask them to send the words to pass on again as one message, or point them to the ticket.',
  read_unknown: 'Whether their message still reads as it did when you read it cannot be checked on this turn, so '
    + 'nothing was sent. Point them to the ticket, or ask them to send the words to pass on again as one message in '
    + 'their own conversation with you.',
  no_words: 'Their message has no words to pass on, and attachments are never passed on, so nothing was sent. '
    + 'Ask them to send the answer in words, or to add a file on the ticket.',
  other_exchange: 'Their message is not in the exchange this turn answers, so where it belongs cannot be told. '
    + 'Ask them to write on the ticket.',
  card_gone: 'The message they answered under is gone, so where their reply belongs cannot be told. '
    + 'Ask them to write on the ticket.',
} as const satisfies Record<Exclude<OwnTypedTurn['kind'], 'own'> | 'edited' | 'card_gone', string>

/** The steer already written for this message in this workspace: who wrote it, its words and its work. */
const steerReceipt = async (
  prisma: Pick<Prisma.TransactionClient, 'message'>,
  workspaceThreadId: string,
  clientMessageId: string,
): Promise<{ messageId: string; workId: string; userId: string | null; content: string } | null> => {
  const existing = await prisma.message.findFirst({ where: { threadId: workspaceThreadId, clientMessageId },
    select: { id: true, metadata: true, userId: true, content: true } })
  if (!existing) return null
  const workId = isJsonRecord(existing.metadata) ? existing.metadata[TICKET_WORK_STEER_WORK_ID_METADATA_KEY] : null
  return typeof workId === 'string'
    ? { messageId: existing.id, workId, userId: existing.userId, content: existing.content }
    : null
}

/**
 * A repeat of a steer already written: the same person, and their message as
 * it reads now (not deleted, the same words) is the one that was passed on.
 * An edit since means a correction, which belongs on the ticket.
 */
const answerRepeat = async (
  context: BuiltinToolRuntimeContext,
  receipt: { messageId: string; workId: string; content: string },
  taskId: string,
): Promise<TicketSteerOutcome> => {
  const now = await context.prisma.message.findFirst({
    where: { id: context.run.messageId, threadId: context.run.threadId, deletedAt: null },
    select: { content: true },
  })
  if (!now || now.content.trim() !== receipt.content) return refused(REFUSALS.edited, taskId)
  const attachments = await context.prisma.attachment.count({ where: { messageId: context.run.messageId } })
  return { kind: 'forwarded', messageId: receipt.messageId, workId: receipt.workId, taskId,
    attachmentsLeftOut: attachments > 0 }
}

/**
 * The steer's audit row: ids only, the person's, with the credential of the connected app whose message
 * asked. A failure is logged: the steer is already on its way, so the tool must not say nothing was sent.
 */
const auditSteer = async (
  context: BuiltinToolRuntimeContext,
  steer: { organizationId: string; userId: string; workspaceThreadId: string; messageId: string
    agentCredentialId: string | undefined
    work: { id: string; taskId: string; projectId: string } },
): Promise<void> => {
  const { agentCredentialId } = steer
  await writeAuditEntry(context.prisma, {
    organizationId: steer.organizationId,
    projectId: steer.work.projectId,
    teamId: resolveRunTeamId(context),
    actorType: 'user',
    actorId: steer.userId,
    action: 'ticket.work_steered',
    resourceType: 'thread',
    resourceId: steer.workspaceThreadId,
    outcome: 'success',
    metadata: {
      agentId: context.agentId,
      workId: steer.work.id,
      taskId: steer.work.taskId,
      messageId: steer.messageId,
      fromMessageId: context.run.messageId,
      ...(agentCredentialId ? { agentCredentialId, via: 'mcp_agent_credential' } : { via: 'agent_tool' }),
    },
    requestId: context.actorContext.actionContext.requestId,
  }).catch((error: unknown) => {
    console.error('[worker] a ticket steer was not audited', error)
  })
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
  if (!userId) return refused('Only the person you are talking to can answer a ticket, on their own turn.')
  // Nothing of the ticket is named back before the person may open its workspace.
  const admitted = await context.prisma.thread.count({ where: {
    id: input.workspaceThreadId,
    channel: { organizationId: workspace.organizationId, deletedAt: null, archivedAt: null },
    AND: [await ticketWorkspaceAdmissionWhere(context.prisma, { viewer: {
      isOrganizationAdmin: false, organizationId: workspace.organizationId, teamId: resolveRunTeamId(context), userId,
    } })],
  } })
  if (!admitted) return refused('That ticket\'s work thread is unavailable to the person you are talking to.')

  // Whose turn this is comes first: a repeat is answered only on the person's own turn.
  const turn = await personsOwnChatTurn(context, userId)
  if (turn.kind !== 'own') return refused(REFUSALS.not_own, workspace.taskId)
  // One steer per message and workspace: a repeat by the same person answers with the work the first reached.
  const clientMessageId = `ticket-steer:${context.run.messageId}:${input.workspaceThreadId}`
  const receipt = await steerReceipt(context.prisma, input.workspaceThreadId, clientMessageId)
  if (receipt && receipt.userId === userId) return answerRepeat(context, receipt, workspace.taskId)

  const own = await personsOwnTypedTurn(context, userId, turn)
  if (own.kind !== 'own') return refused(REFUSALS[own.kind], workspace.taskId)
  if (input.proposedWords !== undefined && input.proposedWords.trim() !== own.content) {
    return refused('Only the person\'s own message goes to a ticket, word for word, never your words. '
      + 'Pass on exactly what they wrote, or ask them to write on the ticket.', workspace.taskId)
  }
  const exchange = messageExchangeOf({ messageId: context.run.messageId, messageRootId: own.rootMessageId,
    runAnchor: own.runAnchor })
  if (exchange.kind !== 'exchange') return refused(REFUSALS.other_exchange, workspace.taskId)
  const cardWork = await cardOfExchange(context.prisma, { threadId: context.run.threadId, agentId: context.agentId,
    rootMessageId: exchange.rootMessageId })
  if (cardWork.kind === 'unreadable') return refused(REFUSALS.card_gone, workspace.taskId)
  const cardWorkId = cardWork.kind === 'card' ? cardWork.workId : null

  const work = await context.prisma.agentTicketWork.findFirst({
    where: { threadId: input.workspaceThreadId,
      ...(cardWorkId ? { id: cardWorkId } : { status: { in: [...LIVE] } }) },
    orderBy: { startedAt: 'desc' },
    select: { id: true, status: true, taskId: true, projectId: true,
      trigger: { select: { enabled: true, status: true, config: true } } },
  })
  if (cardWorkId && !work) {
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

  const written = await context.prisma.$transaction(async (tx) => {
    // Lock order, as every writer of a card takes it: this steer's own lock, then the card's
    // (`lockTicketWorkCard`, which the card's news and its deletion take before anything of the card), then rows.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientMessageId}, 0))`
    if (cardWorkId) await lockTicketWorkCard(tx, cardWorkId)
    // The message passed on is the person's message as it reads now: not deleted, the words the run read.
    // Held until the steer commits, so an edit lands after it and a repeat finds it changed.
    const [current] = await tx.$queryRaw<Array<{ content: string }>>(Prisma.sql`
      SELECT content FROM messages WHERE id = ${context.run.messageId}::uuid AND deleted_at IS NULL
      FOR SHARE`)
    const raced = await steerReceipt(tx, input.workspaceThreadId, clientMessageId)
    // A concurrent call wrote first: checked as the first receipt is, by its author and its words.
    if (raced) {
      if (raced.userId !== userId) return 'not_own' as const
      if (!current || current.content.trim() !== raced.content) return 'edited' as const
      return { ...raced, replayed: true }
    }
    // The card answered under is still there as the steer is written: its deletion, under the same lock,
    // commits wholly before or after this.
    if (cardWorkId) {
      const card = await cardOfExchange(tx, { threadId: context.run.threadId, agentId: context.agentId,
        rootMessageId: exchange.rootMessageId })
      if (card.kind !== 'card' || card.workId !== cardWorkId) return 'card_gone' as const
    }
    // Nothing was sent yet, so other words or a deletion since the run read it is no earlier version: it is a
    // change of mind. The words compared are the ones the run's transcript holds, so own.content is them too.
    if (!current) return 'changed_meanwhile' as const
    const read = againstRunRead(context, current.content)
    if (read !== 'same') return read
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
    return { messageId: created.id, workId: work.id, replayed: false }
  })
  if (typeof written === 'string') return refused(REFUSALS[written], work.taskId)
  if (!written) return refused(WAKE_REFUSALS.work_ended, work.taskId)
  if (!written.replayed) {
    await auditSteer(context, { organizationId: workspace.organizationId, userId, work,
      agentCredentialId: turn.agentCredentialId, workspaceThreadId: input.workspaceThreadId,
      messageId: written.messageId })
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
  return { kind: 'forwarded', messageId: written.messageId, workId: written.workId, taskId: work.taskId,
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
