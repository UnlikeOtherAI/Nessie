import { Prisma, type PrismaClient, type RunSteeringInputDropReason } from '@prisma/client'
import { AuthorizedActionContextSchema, isPersonAuthoredMessageMetadata } from '@nessie/schemas'

import { conversationDeliveryWhere } from './conversation-message-admission.js'
import { pendingRunAdmissionJoins } from './independent-run-admission.js'
import { channelOwningTeamIdSql } from './team-scope.js'
import { acquireThreadRunLock, RUN_STEERED_EVENT, runPrincipalWhere } from './thread-run-claim.js'
import { purposeDrainsAlone } from './thread-serialization.js'

// A message that reaches a working run (docs/standards/tech-and-run-budgets.md
// → "A message reaches a working run").
//
// A working run takes two kinds of steer from the person it works for. A chat
// steer is an ordinary message in the run's own exchange — the reply thread it
// answers in, or the main chat — which waits as a `RunThreadPendingMessage`
// like any message for a busy (agent, thread) and would otherwise drain into a
// follow-up run when this one ends. A thought steer is a `RunSteeringInput`
// typed into the run's own thought process, addressed to that run alone. These
// are the halves of that hand-over the database owns: which waiting rows are
// provably that person's, in one arrival order; the claims that take them; and
// the mark a thought steer gets when its run ends first.

type ThreadSlot = { agentId: string; principalUserId?: string; threadId: string }

/** The run a steer is for, and the one exchange its chat steers come from. */
export type SteeringSlot = ThreadSlot & {
  /**
   * The reply root the run answers under, or null when it answers in the main
   * chat. A chat steer sits in exactly this exchange: a reply under this root,
   * or a top-level message when it is null.
   */
  exchangeRootMessageId: string | null
  /** The run's stored `Run.steeringRequesterUserId`: the only person it takes steers from. */
  requesterUserId: string
  runId: string
}

const STEERING_MESSAGE_SELECT = {
  agentId: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  channelDecision: true,
  content: true,
  createdAt: true,
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  metadata: true,
  onBehalfOfUserId: true,
  role: true,
  thread: { select: { channel: { select: { id: true, visibility: true } } } },
  userId: true,
} satisfies Prisma.MessageSelect

/** A chat message waiting for the run, as the claim takes it (by `seq`). */
export type ChatSteeringCandidate = {
  kind: 'chat'
  message: Prisma.MessageGetPayload<{ select: typeof STEERING_MESSAGE_SELECT }>
  messageId: string
  seq: bigint
}

/** A thought steer waiting for the run: its words and nothing else. */
export type ThoughtSteeringCandidate = {
  content: string
  createdAt: Date
  inputId: string
  kind: 'thought'
}

export type SteeringCandidate = ChatSteeringCandidate | ThoughtSteeringCandidate

const owningTeam = channelOwningTeamIdSql(Prisma.sql`c`)

const arrivedAt = (candidate: SteeringCandidate): number =>
  (candidate.kind === 'chat' ? candidate.message.createdAt : candidate.createdAt).getTime()

const readChatSteerAdmissions = async (
  db: Pick<PrismaClient, '$queryRaw'>, seqs: bigint[], requesterUserId: string,
): Promise<Map<bigint, string>> => {
  const rows = await db.$queryRaw<Array<{ seq: bigint; deliveryId: string }>>(Prisma.sql`
    SELECT p.seq, delivery.id AS "deliveryId" FROM run_thread_pending_messages p
    ${pendingRunAdmissionJoins}
    JOIN agent_trigger_deliveries delivery ON delivery.id = p.trigger_delivery_id
    WHERE p.seq IN (${Prisma.join(seqs)}) AND chat.allowed IS TRUE
      AND delivery.source = 'explicit_human_start' AND delivery.payload->>'kind' = 'conversation_message'
      AND delivery.payload->>'actorId' = ${requesterUserId}
      AND nested_explicit_start_subject(delivery.payload::jsonb, c.organization_id, ${owningTeam}) IS NOT NULL
  `)
  return new Map(rows.map((row) => [row.seq, row.deliveryId]))
}

/**
 * Chat steers the run may take: the person it works for wrote them, live, in a
 * composer, in the run's own exchange — nothing else.
 *
 * Every condition is structural, and each excludes something that must keep
 * draining on its own: another sender's row; a message in another exchange (a
 * reply in another thread, a top-level message for a threaded run, a reply for
 * a run answering in the main chat); a card's answer, whose run executes the
 * pressed button's call; a row that drains alone (a wake, a brief, a mailbox
 * delivery), carries pinned instructions or its own credit cap; a trigger fire
 * or a scheduled to-do; and any message without the composer's authorship
 * mark, which no relayed post, voice hand-off or server-authored row carries.
 * What cannot be proved an ordinary message stays where it is.
 */
const findChatSteers = async (
  prisma: Pick<PrismaClient, 'runThreadPendingMessage' | '$queryRaw'>,
  input: SteeringSlot,
  seqs?: readonly bigint[],
): Promise<Array<ChatSteeringCandidate & { triggerDeliveryId: string }>> => {
  const rows = await prisma.runThreadPendingMessage.findMany({
    where: {
      agentId: input.agentId,
      threadId: input.threadId,
      ...runPrincipalWhere(input.principalUserId),
      ...(seqs ? { seq: { in: [...seqs] } } : {}),
      interactive: true,
      mailboxMessageId: null,
      promptOverride: null,
      todoTemplateId: null,
      triggerDelivery: { is: conversationDeliveryWhere },
      launchParentRunId: null,
      triggerId: { not: null },
      message: {
        agentCardResponses: { none: {} },
        deletedAt: null,
        role: 'user',
        rootMessageId: input.exchangeRootMessageId,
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
      triggerDeliveryId: true,
    },
  })
  if (!rows.length) return []
  const admitted = await readChatSteerAdmissions(prisma, rows.map(row => row.seq), input.requesterUserId)
  return rows.flatMap((row) => {
    const actorContext = AuthorizedActionContextSchema.safeParse(row.actorContext)
    const ordinary = row.creditBudgetIntent === null
      && actorContext.success
      && actorContext.data.actor.actorType === 'user'
      && actorContext.data.actor.actorId === input.requesterUserId
      && !purposeDrainsAlone(actorContext.data.actionContext.purpose)
      && isPersonAuthoredMessageMetadata(row.message.metadata)
    const deliveryId = admitted.get(row.seq)
    return ordinary && deliveryId && deliveryId === row.triggerDeliveryId ? [{
      kind: 'chat' as const, message: row.message, messageId: row.messageId, seq: row.seq,
      triggerDeliveryId: deliveryId,
    }] : []
  })
}

/**
 * Everything the run may take now, chat and thought steers in one arrival
 * order. A thought steer is this run's own input from its requester that has
 * been neither read nor dropped; it has no exchange, because it was addressed
 * to the run itself.
 */
export const findSteeringCandidates = async (
  prisma: PrismaClient,
  input: SteeringSlot,
): Promise<SteeringCandidate[]> => {
  const [chat, inputs] = await Promise.all([
    findChatSteers(prisma, input),
    prisma.runSteeringInput.findMany({
      where: { droppedAt: null, runId: input.runId, takenAt: null, userId: input.requesterUserId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { content: true, createdAt: true, id: true },
    }),
  ])
  const thoughts = inputs.map((row): ThoughtSteeringCandidate => ({
    content: row.content, createdAt: row.createdAt, inputId: row.id, kind: 'thought',
  }))
  // Each list is already in order; the sort is stable, so a chat steer stays
  // ahead of a thought steer written in the same millisecond.
  return [...chat, ...thoughts].sort((left, right) => arrivedAt(left) - arrivedAt(right))
}

/**
 * Take waiting chat rows for a working run, inside the caller's transaction, so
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
  input: SteeringSlot & { seqs: readonly bigint[]; taskId: string },
): Promise<Array<{ messageId: string; seq: bigint }>> => {
  await acquireThreadRunLock(tx, input.agentId, input.principalUserId, input.threadId)
  const claimed = await findChatSteers(tx, input, input.seqs)
  if (!claimed.length) return []
  await tx.run.update({ where: { id: input.runId, agentId: input.agentId, threadId: input.threadId },
    data: { drainedTriggerDeliveryIds: { push: claimed.map(row => row.triggerDeliveryId) } } })
  await tx.runThreadPendingMessage.deleteMany({
    where: { seq: { in: claimed.map((row) => row.seq) } },
  })
  await tx.taskEvent.create({
    data: {
      eventType: RUN_STEERED_EVENT,
      payload: { messageIds: claimed.map((row) => row.messageId), runId: input.runId },
      taskId: input.taskId,
    },
  })
  return claimed.map(({ messageId, seq }) => ({ messageId, seq }))
}

/**
 * Take this run's thought steers, inside the caller's transaction: stamp
 * `taken_at` on those still waiting and answer their ids. One guarded
 * statement, so the end-of-run mark (`dropWaitingSteeringInputs`) or a second
 * executor cannot also take or drop one — under Postgres's row locks whichever
 * writes second re-reads the row and finds it no longer waiting. The caller
 * names the chunk each became (`recordSteeringInputChunk`) before it commits.
 */
export const claimSteeringInputs = async (
  tx: Prisma.TransactionClient,
  input: { inputIds: readonly string[]; runId: string },
): Promise<string[]> => {
  if (input.inputIds.length === 0) return []
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE run_steering_inputs
    SET taken_at = now()
    WHERE run_id = ${input.runId}::uuid
      AND id IN (${Prisma.join(input.inputIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND taken_at IS NULL
      AND dropped_at IS NULL
    RETURNING id::text AS id
  `)
  return rows.map((row) => row.id)
}

/** The `message` chunk a taken thought steer was read as (`run_thinking_chunks.id`). */
export const recordSteeringInputChunk = async (
  tx: Prisma.TransactionClient,
  input: { chunkId: bigint; inputId: string },
): Promise<void> => {
  await tx.runSteeringInput.update({ where: { id: input.inputId }, data: { chunkId: input.chunkId } })
}

/**
 * The run ended before it read these: every thought steer still waiting is
 * marked dropped, with why, and nothing is deleted — the row is the record the
 * thought process shows its author. Guarded like the claim, so a steer taken
 * at the run's last boundary keeps `taken_at` and never gets both outcomes.
 */
export const dropWaitingSteeringInputs = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { reason: RunSteeringInputDropReason; runId: string },
): Promise<number> =>
  prisma.$executeRaw(Prisma.sql`
    UPDATE run_steering_inputs
    SET dropped_at = now(), drop_reason = ${input.reason}::"RunSteeringInputDropReason"
    WHERE run_id = ${input.runId}::uuid
      AND taken_at IS NULL
      AND dropped_at IS NULL
  `)

/** Every message a run took mid-run, so its end can take their working markers off. */
export const steeredMessageIdsOfRun = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  runId: string,
  options?: { requireIntactClaims: boolean },
): Promise<string[]> => {
  const events = await prisma.taskEvent.findMany({
    where: { eventType: RUN_STEERED_EVENT, task: { runId } },
    select: { payload: true },
  })
  return events.flatMap(({ payload }) => {
    const messageIds = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>).messageIds
      : null
    if (options?.requireIntactClaims && (!Array.isArray(messageIds) || messageIds.length === 0
      || messageIds.some(id => typeof id !== 'string' || !id)
      || (payload as Record<string, unknown>).runId !== runId)) {
      throw new Error('The run has an unreadable steering claim.')
    }
    return Array.isArray(messageIds)
      ? messageIds.filter((id): id is string => typeof id === 'string')
      : []
  })
}
