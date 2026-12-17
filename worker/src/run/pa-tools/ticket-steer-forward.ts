import { Prisma } from '@prisma/client'
import { steeredMessageIdsOfRun } from '@nessie/db'
import { isJsonRecord, publishMessageEnvelope } from '@nessie/runtime'
import {
  isPersonAuthoredMessageMetadata, readTicketWorkStarted, TICKET_WORK_LIVE_STATUSES, TICKET_WORK_STEER_METADATA_KEY,
  TICKET_WORK_STEER_WORK_ID_METADATA_KEY, TicketChangedStoredConfigSchema, ticketWorkThreadMessageOutcome,
  type TicketWorkThreadMessageOutcome,
} from '@nessie/schemas'
import {
  canActorEditProjectBoards, enqueueTicketWorkThreadMessage, findTicketWorkThread, ticketWorkspaceAdmissionWhere,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { liveRequesterOf } from '../execute/requester-authority.js'
import { isPersonsOwnTurn, loadTurnMessages } from '../project-operator-admission.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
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
 * - this is the person's own live turn (`liveRequesterOf`), acting as
 *   themselves for no purpose, on a run no trigger, delegation or parent
 *   launched, that nobody else resumed (`isPersonsOwnTurn`), and that holds
 *   exactly one message: drained, batched and steered messages all count;
 * - that message is one they typed in a composer, with no restricted basis or
 *   private source of its own (a typed message carries none; tool posts are
 *   not person-authored);
 * - they may open the workspace by its own admission
 *   (`ticketWorkspaceAdmissionWhere`) in a live room, asked before any ticket
 *   is named back, and can edit the ticket's board now
 *   (`canActorEditProjectBoards`);
 * - inside a card's exchange — the message's own reply root, which must be the
 *   run's and readable in this conversation — the workspace is that card's
 *   work's;
 * - the work it names is the thread's live one and its trigger follows thread
 *   messages (`ticketWorkThreadMessageOutcome`), checked again when the steer
 *   is dispatched.
 *
 * The steer's receipt is keyed by the message and the workspace, so a retry,
 * a restarted turn or a second tool call answers with the work the first one
 * reached and writes nothing. Anything else is refused with the reason, and
 * the ticket to point to once the person may see it.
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

const NOT_OWN_TURN = 'Only the one message the person just typed to you can go to a ticket, word for word. '
  + 'Ask them to write on the ticket.'

type OwnMessage = { content: string; attachments: number; rootMessageId: string | null }

/**
 * The one message the person typed that started this turn, if the turn is
 * theirs alone (see the list above), or `restricted` when it carries a source.
 */
const ownTypedMessage = async (
  context: BuiltinToolRuntimeContext,
  userId: string,
): Promise<OwnMessage | 'restricted' | null> => {
  const asker = context.consumedSources ? liveRequesterOf(context.consumedSources, context.actorContext) : null
  if (!asker || asker.userId !== userId || asker.messageId !== context.run.messageId) return null
  if (context.run.interactive !== true) return null
  if (context.run.resumedByUserId && context.run.resumedByUserId !== userId) return null
  const run = await context.prisma.run.findFirst({
    where: { id: context.run.id, threadId: context.run.threadId, status: 'running', cancelRequestedAt: null,
      triggerMessageId: context.run.messageId, triggerId: null, triggerDeliveryId: null,
      delegationInvocationId: null, launchParentRunId: null },
    select: { triggerMessageId: true, drainedMessageIds: true, replyRootMessageId: true,
      continuationOfRunId: true, restartOfRunId: true },
  })
  if (!run) return null
  const turn = new Set([context.run.messageId, ...run.drainedMessageIds, ...(context.run.batchMessageIds ?? []),
    ...await steeredMessageIdsOfRun(context.prisma, context.run.id)])
  if (turn.size !== 1) return null
  if (!isPersonsOwnTurn({ actorId: userId, messageId: context.run.messageId, threadId: context.run.threadId,
    batchMessageIds: context.run.batchMessageIds ?? null, run, resumedByUserId: context.run.resumedByUserId ?? null,
    messages: await loadTurnMessages(context.prisma, [context.run.messageId]) })) return null
  const message = await context.prisma.message.findFirst({
    where: { id: context.run.messageId, threadId: context.run.threadId, role: 'user', userId, deletedAt: null },
    select: { content: true, metadata: true, rootMessageId: true,
      _count: { select: { basisScopes: true, disclosureSources: true } } },
  })
  if (!message || !isPersonAuthoredMessageMetadata(message.metadata)) return null
  // The exchange the message was typed in is the run's; a disagreement is not this person's turn.
  if (message.rootMessageId !== run.replyRootMessageId) return null
  if (message._count.basisScopes > 0 || message._count.disclosureSources > 0) return 'restricted'
  // `Attachment.messageId` is an app-enforced pointer, not a relation.
  const attachments = await context.prisma.attachment.count({ where: { messageId: context.run.messageId } })
  return { content: message.content.trim(), attachments, rootMessageId: message.rootMessageId }
}

/**
 * The card this message answers under: none outside an exchange, the card's
 * work when its root is a ticket work card, or `unreadable` when the root it
 * names is gone from this conversation.
 */
const cardWorkOf = async (
  context: BuiltinToolRuntimeContext,
  rootMessageId: string | null,
): Promise<{ workId: string | null } | 'unreadable'> => {
  if (!rootMessageId) return { workId: null }
  const root = await context.prisma.message.findFirst({
    where: { id: rootMessageId, threadId: context.run.threadId, deletedAt: null },
    select: { role: true, agentId: true, metadata: true },
  })
  if (!root) return 'unreadable'
  const card = root.role === 'assistant' && root.agentId === context.agentId ? readTicketWorkStarted(root.metadata) : null
  return { workId: card?.workId ?? null }
}

/** The steer already written for this message in this workspace, and the work it named. */
const steerReceipt = async (
  prisma: Pick<Prisma.TransactionClient, 'message'>,
  workspaceThreadId: string,
  clientMessageId: string,
): Promise<{ messageId: string; workId: string } | null> => {
  const existing = await prisma.message.findFirst({ where: { threadId: workspaceThreadId, clientMessageId },
    select: { id: true, metadata: true } })
  if (!existing) return null
  const workId = isJsonRecord(existing.metadata) ? existing.metadata[TICKET_WORK_STEER_WORK_ID_METADATA_KEY] : null
  return typeof workId === 'string' ? { messageId: existing.id, workId } : null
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
    id: input.workspaceThreadId, channel: { organizationId: workspace.organizationId, deletedAt: null, archivedAt: null },
    AND: [await ticketWorkspaceAdmissionWhere(context.prisma, { viewer: {
      isOrganizationAdmin: false, organizationId: workspace.organizationId, teamId: resolveRunTeamId(context), userId,
    } })],
  } })
  if (!admitted) return refused('That ticket\'s work thread is unavailable to the person you are talking to.')
  const own = await ownTypedMessage(context, userId)
  if (!own) return refused(NOT_OWN_TURN, workspace.taskId)
  if (own === 'restricted') {
    return refused('Their message carries restricted content, so it cannot be passed on. Ask them to write on the ticket.',
      workspace.taskId)
  }
  if (input.proposedWords !== undefined && input.proposedWords.trim() !== own.content) {
    return refused('Only the person\'s own message goes to a ticket, word for word, never your words. '
      + 'Pass on exactly what they wrote, or ask them to write on the ticket.', workspace.taskId)
  }
  const cardWork = await cardWorkOf(context, own.rootMessageId)
  if (cardWork === 'unreadable') {
    return refused('The message they answered under is gone, so where their reply belongs cannot be told. '
      + 'Ask them to write on the ticket.', workspace.taskId)
  }

  // One steer per message and workspace: a repeat answers with the work the first one reached.
  const clientMessageId = `ticket-steer:${context.run.messageId}:${input.workspaceThreadId}`
  const receipt = await steerReceipt(context.prisma, input.workspaceThreadId, clientMessageId)
  if (receipt) {
    return { kind: 'forwarded', messageId: receipt.messageId, workId: receipt.workId, taskId: workspace.taskId,
      attachmentsLeftOut: own.attachments > 0 }
  }

  const work = await context.prisma.agentTicketWork.findFirst({
    where: { threadId: input.workspaceThreadId,
      ...(cardWork.workId ? { id: cardWork.workId } : { status: { in: [...LIVE] } }) },
    orderBy: { startedAt: 'desc' },
    select: { id: true, status: true, taskId: true, projectId: true,
      trigger: { select: { enabled: true, status: true, config: true } } },
  })
  if (cardWork.workId && !work) {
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
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientMessageId}, 0))`
    const raced = await steerReceipt(tx, input.workspaceThreadId, clientMessageId)
    if (raced) return { ...raced, replayed: true }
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
