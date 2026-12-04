import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext, RunCreditBudgetIntent } from '@nessie/schemas'

// A single transaction lock governs both the admission and drain sides.
// Statuses that count as "a run is in flight for this (agent, thread)".
// `waiting_approval` is in-flight: the run resumes after the approval, so new
// messages must pend rather than interleave.
const ACTIVE_THREAD_RUN_STATUSES = [
  'pending',
  'running',
  'waiting_approval',
  'waiting_input',
] as const

// Transaction-scoped advisory lock serializing claim vs. drain for one
// (agent, principal, thread) tuple. Released automatically at commit/rollback.
export const acquireThreadRunLock = async (
  tx: Prisma.TransactionClient,
  agentId: string,
  principalUserId: string | undefined,
  threadId: string,
): Promise<void> => {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${agentId}:${principalUserId ?? 'ordinary'}:${threadId}`}, 0))`,
  )
}

/**
 * The same lock, for a caller that must read one (agent, thread)'s pending
 * rows consistently with its claims and drains: a `ticket.work` wake that
 * folds its event into a kickoff still pending for the same work record. A
 * drain holding it has either already taken that kickoff (the wake then
 * pends its own) or has not started (the run it starts will read the folded
 * kickoff). Transaction-scoped, and re-entrant within the transaction.
 */
export const lockThreadRunSlot = (
  tx: Prisma.TransactionClient,
  input: { agentId: string; principalUserId?: string; threadId: string },
): Promise<void> => acquireThreadRunLock(tx, input.agentId, input.principalUserId, input.threadId)

export const runPrincipalWhere = (principalUserId: string | undefined) =>
  principalUserId === undefined ? { principalUserId: null } : { principalUserId }

export const findActiveThreadRun = async (
  tx: Prisma.TransactionClient,
  agentId: string,
  principalUserId: string | undefined,
  threadId: string,
): Promise<{ id: string } | null> => {
  return tx.run.findFirst({
    where: {
      agentId,
      ...runPrincipalWhere(principalUserId),
      threadId,
      status: { in: [...ACTIVE_THREAD_RUN_STATUSES] },
    },
    select: { id: true },
  })
}

/**
 * What a working run writes on its task when it takes messages that were
 * waiting for it (`claimSteeringMessages`, `thread-steering.ts`): the ids it
 * took, which the redelivery guard below and the run's terminal cleanup read.
 */
export const RUN_STEERED_EVENT = 'run.steered'

/**
 * What a run a person paused writes on its task as it hands over (the
 * worker's `prepareRunPause`): who asked and when. Its terminal cleanup reads
 * it to tell a pause from an ordinary finish.
 */
export const RUN_PAUSED_EVENT = 'run.paused'

/**
 * Whether this run already took the message mid-run. Its pending marker is
 * gone by then and the message triggered no run, so this event is the only
 * record that the message is being answered.
 */
const runTookMessage = async (
  tx: Prisma.TransactionClient,
  runId: string,
  messageId: string,
): Promise<boolean> =>
  (await tx.taskEvent.findFirst({
    where: {
      eventType: RUN_STEERED_EVENT,
      payload: { path: ['messageIds'], array_contains: [messageId] },
      task: { runId },
    },
    select: { id: true },
  })) !== null

export type ThreadRunClaimOutcome = 'claimed' | 'pended' | 'duplicate'

// Claim the (agent, thread) run slot inside the caller's transaction. On
// 'claimed' the caller creates its run + task + queue job in the same
// transaction, so the slot is visibly occupied at commit. On 'pended' the
// message was recorded for the batched follow-up instead; the caller creates
// no run. On 'duplicate' the delivery is an at-least-once redelivery of a job
// that already committed (a run with this triggerMessageId — ANY status,
// since even a terminal run proves the message was delivered — an existing
// pending marker, or the run in flight having taken the message mid-run):
// the caller must no-op, creating neither run nor pending
// row. Without the duplicate guard a redelivered decide job would see its own
// committed run still active, pend the same message again, and the drain
// would deliver a second reply.
export const claimThreadRunOrPend = async (
  tx: Prisma.TransactionClient,
  input: {
    agentId: string
    principalUserId?: string
    threadId: string
    pending: {
      actorContext: AuthorizedActionContext
      creditBudgetIntent?: RunCreditBudgetIntent
      creditBudgetAuthorizerContext?: AuthorizedActionContext
      channelId: string
      interactive: boolean
      // The mailbox delivery this pend stands for, so the drain can link the
      // follow-up run to the step the mail was sent for.
      mailboxMessageId?: string
      messageId: string
      promptOverride?: string
      replyPlacement?: 'thread' | 'channel'
      // Trigger provenance, set only by trigger-fire paths. Copied onto the
      // batched follow-up run when the LATEST pending row carries it.
      launchParentRunId?: string
      triggerId?: string
      triggerDeliveryId?: string
      todoTemplateId?: string
    }
  },
): Promise<ThreadRunClaimOutcome> => {
  await acquireThreadRunLock(tx, input.agentId, input.principalUserId, input.threadId)

  const alreadyDelivered = await tx.run.findFirst({
    where: {
      agentId: input.agentId,
      ...runPrincipalWhere(input.principalUserId),
      threadId: input.threadId,
      OR: [
        { triggerMessageId: input.pending.messageId },
        { drainedMessageIds: { has: input.pending.messageId } },
      ],
    },
    select: { id: true },
  })
  if (alreadyDelivered) {
    return 'duplicate'
  }
  const alreadyPended = await tx.runThreadPendingMessage.findFirst({
    where: {
      agentId: input.agentId,
      messageId: input.pending.messageId,
      ...runPrincipalWhere(input.principalUserId),
    },
    select: { seq: true },
  })
  if (alreadyPended) {
    return 'duplicate'
  }

  const active = await findActiveThreadRun(
    tx,
    input.agentId,
    input.principalUserId,
    input.threadId,
  )
  if (!active) {
    return 'claimed'
  }
  // The run in flight may already have taken this message at a boundary and
  // deleted its marker; a redelivered decide job must not pend it again.
  if (await runTookMessage(tx, active.id, input.pending.messageId)) {
    return 'duplicate'
  }

  await tx.runThreadPendingMessage.create({
    data: {
      agentId: input.agentId,
      principalUserId: input.principalUserId ?? null,
      threadId: input.threadId,
      messageId: input.pending.messageId,
      channelId: input.pending.channelId,
      interactive: input.pending.interactive,
      mailboxMessageId: input.pending.mailboxMessageId ?? null,
      promptOverride: input.pending.promptOverride ?? null,
      replyPlacement: input.pending.replyPlacement ?? null,
      actorContext: JSON.parse(
        JSON.stringify(input.pending.actorContext),
      ) as Prisma.InputJsonValue,
      ...(input.pending.creditBudgetIntent ? {
        creditBudgetIntent: input.pending.creditBudgetIntent,
        creditBudgetAuthorizerContext: JSON.parse(JSON.stringify(
          input.pending.creditBudgetAuthorizerContext ?? input.pending.actorContext,
        )) as Prisma.InputJsonValue,
      } : {}),
      launchParentRunId: input.pending.launchParentRunId ?? null,
      triggerId: input.pending.triggerId ?? null,
      triggerDeliveryId: input.pending.triggerDeliveryId ?? null,
      todoTemplateId: input.pending.todoTemplateId ?? null,
    },
  })
  return 'pended'
}

// Claim-side probe for paths that must REJECT instead of pending when the
// slot is held (a human explicitly restarting into a busy thread gets a clear
// 409, not a silent queue). Takes the same advisory lock, so the answer is
// race-free against concurrent claims and drains inside this transaction.
export const isThreadRunSlotBusy = async (
  tx: Prisma.TransactionClient,
  input: { agentId: string; principalUserId?: string; threadId: string },
): Promise<boolean> => {
  await acquireThreadRunLock(tx, input.agentId, input.principalUserId, input.threadId)
  return (
    await findActiveThreadRun(tx, input.agentId, input.principalUserId, input.threadId)
  ) !== null
}

