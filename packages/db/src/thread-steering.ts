import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, isPersonAuthoredMessageMetadata } from '@nessie/schemas'

import { acquireThreadRunLock, RUN_STEERED_EVENT, runPrincipalWhere } from './thread-run-claim.js'
import { purposeDrainsAlone } from './thread-serialization.js'

// A message that reaches a working run (docs/standards/tech-and-run-budgets.md
// → "A message reaches a working run").
//
// While an (agent, thread) run is in flight every new message for that agent
// waits as a `RunThreadPendingMessage` and is drained into a follow-up run when
// the run ends. In a room whose only person is the one the run works for, a
// waiting message from that person is theirs to add to the work, so the run
// takes it at its next boundary instead — and the drain must then never answer
// it again. These are the two halves of that hand-over the database owns: which
// waiting rows are provably that person's ordinary messages, and the claim that
// removes them under the slot's lock.

type ThreadSlot = { agentId: string; principalUserId?: string; threadId: string }

const STEERING_MESSAGE_SELECT = {
  agentId: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  channelDecision: true,
  content: true,
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  metadata: true,
  onBehalfOfUserId: true,
  role: true,
  thread: { select: { channel: { select: { id: true, visibility: true } } } },
  userId: true,
} satisfies Prisma.MessageSelect

export type SteeringCandidate = {
  message: Prisma.MessageGetPayload<{ select: typeof STEERING_MESSAGE_SELECT }>
  messageId: string
  seq: bigint
}

/**
 * The waiting rows a working run may take: the person it works for wrote them,
 * live, in a composer, at the top level of the conversation — nothing else.
 *
 * Every condition is structural, and each excludes something that must keep
 * draining on its own: another sender's row; a reply inside a reply thread; a
 * card's answer, whose run executes the pressed button's call; a row that
 * drains alone (a wake, a brief, a mailbox delivery), carries pinned
 * instructions or its own credit cap; a trigger fire or a scheduled to-do; and
 * any message without the composer's authorship mark, which no relayed post,
 * voice hand-off or server-authored row carries. What cannot be proved an
 * ordinary message stays where it is.
 */
export const findSteeringCandidates = async (
  prisma: PrismaClient,
  input: ThreadSlot & { requesterUserId: string },
): Promise<SteeringCandidate[]> => {
  const rows = await prisma.runThreadPendingMessage.findMany({
    where: {
      agentId: input.agentId,
      threadId: input.threadId,
      ...runPrincipalWhere(input.principalUserId),
      interactive: true,
      mailboxMessageId: null,
      promptOverride: null,
      todoTemplateId: null,
      triggerDeliveryId: null,
      triggerId: null,
      message: {
        agentCardResponses: { none: {} },
        deletedAt: null,
        role: 'user',
        rootMessageId: null,
        userId: input.requesterUserId,
      },
    },
    orderBy: [{ message: { createdAt: 'asc' } }, { seq: 'asc' }],
    select: {
      actorContext: true,
      creditBudgetIntent: true,
      message: { select: STEERING_MESSAGE_SELECT },
      messageId: true,
      seq: true,
    },
  })
  return rows.flatMap((row) => {
    const actorContext = AuthorizedActionContextSchema.safeParse(row.actorContext)
    const ordinary = row.creditBudgetIntent === null
      && actorContext.success
      && actorContext.data.actor.actorType === 'user'
      && actorContext.data.actor.actorId === input.requesterUserId
      && !purposeDrainsAlone(actorContext.data.actionContext.purpose)
      && isPersonAuthoredMessageMetadata(row.message.metadata)
    return ordinary ? [{ message: row.message, messageId: row.messageId, seq: row.seq }] : []
  })
}

/**
 * Take waiting rows for a working run, inside the caller's transaction, so
 * whatever the run writes beside the claim — the transcript the messages now
 * belong to — commits with the delete or not at all.
 *
 * Under the slot's lock, like every claim and drain. Only the rows still
 * waiting are taken (a message deleted meanwhile took its row with it), and the
 * run's `run.steered` event names them: the redelivery guard in
 * `claimThreadRunOrPend` and the run's terminal cleanup both read it.
 */
export const claimSteeringMessages = async (
  tx: Prisma.TransactionClient,
  input: ThreadSlot & { runId: string; seqs: readonly bigint[]; taskId: string },
): Promise<Array<{ messageId: string; seq: bigint }>> => {
  await acquireThreadRunLock(tx, input.agentId, input.principalUserId, input.threadId)
  const waiting = await tx.runThreadPendingMessage.findMany({
    where: {
      agentId: input.agentId,
      threadId: input.threadId,
      ...runPrincipalWhere(input.principalUserId),
      seq: { in: [...input.seqs] },
    },
    orderBy: { seq: 'asc' },
    select: { messageId: true, seq: true },
  })
  if (waiting.length === 0) return []
  await tx.runThreadPendingMessage.deleteMany({
    where: { seq: { in: waiting.map((row) => row.seq) } },
  })
  await tx.taskEvent.create({
    data: {
      eventType: RUN_STEERED_EVENT,
      payload: { messageIds: waiting.map((row) => row.messageId), runId: input.runId },
      taskId: input.taskId,
    },
  })
  return waiting
}

/** Every message a run took mid-run, so its end can take their working markers off. */
export const steeredMessageIdsOfRun = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  runId: string,
): Promise<string[]> => {
  const events = await prisma.taskEvent.findMany({
    where: { eventType: RUN_STEERED_EVENT, task: { runId } },
    select: { payload: true },
  })
  return events.flatMap(({ payload }) => {
    const messageIds = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).messageIds
      : null
    return Array.isArray(messageIds)
      ? messageIds.filter((id): id is string => typeof id === 'string')
      : []
  })
}
