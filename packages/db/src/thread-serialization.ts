import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AGENT_REMINDER_PURPOSE,
  AuthorizedActionContextSchema,
  CLIENTS_REPLY_PURPOSE,
  CLIENTS_SERVICE_PURPOSE,
  DEEP_WATER_DELIVERY_PURPOSE,
  EMAIL_TRIGGER_REPLY_PURPOSE,
  GLOBAL_AGENT_BRIEF_PURPOSE,
  isInternalEventPurpose,
  MAILBOX_DELIVERY_PURPOSE,
  matchesActorAuthorityReference,
  parseAgentId,
  parseChannelId,
  parseRunId,
  parseTaskId,
  parseThreadId,
  RunExecuteJobPayloadSchema,
  RunCreditBudgetIntentSchema,
  TASK_SET_DELIVERY_PURPOSE,
  TICKET_WORK_PURPOSE,
  withActionContext,
} from '@nessie/schemas'
import {
  loadMailboxDeliveryStep,
  mailboxDeliveryRunSource,
  recordMailboxDeliveryRun,
} from './mailbox-delivery-run.js'
import {
  pendingRunAdmissionJoins,
  pendingRunSweepAdmission,
  readPendingRunAdmissions,
  settleStalePendingTriggerDeliveries,
} from './independent-run-admission.js'
import { drainedEventIds, lockSlotWakes } from './discarded-trigger-wakes.js'
import { bindRetainedConversationMessages } from './conversation-message-admission.js'
import { findTicketWorkRunLineage } from './ticket-work-run-lineage.js'
import { enqueueRunExecution } from './queue.js'
import { filterPendingTicketQuestions } from './ticket-kickoff-withdrawal.js'
import { acquireThreadRunLock, findActiveThreadRun, runPrincipalWhere } from './thread-run-claim.js'

export { claimThreadRunOrPend, isThreadRunSlotBusy, lockThreadRunSlot } from './thread-run-claim.js'
export type { ThreadRunClaimOutcome } from './thread-run-claim.js'

// Per-(agent, principal, thread) run serialization. `principal` is null for
// ordinary bindings and PA DMs, and is the PA-presence owner in a shared room.
//
// Invariant: at most ONE in-flight run per (agent, thread). A message that
// arrives while a run is in flight is recorded as a durable
// `RunThreadPendingMessage` row instead of spawning a concurrent run; when the
// in-flight run reaches a terminal state (completed, cancelled, failed —
// including a run that had no model to start on), the terminal path batches ordinary pending
// rows in arrival order. Trigger deliveries and rows in `DRAINS_ALONE_PURPOSES` —
// mailbox deliveries (peer-delegated briefs, task-set deliveries, plan and
// workflow step mail), global-agent briefs, ticket-work and reminder wakes, DeepWater
// delivery wakes, customer reply wakes and customer service runs — drain one
// at a time, each as its own follow-up run under its own actor context,
// principal and reply root. No message is lost across a
// worker crash: the row is the pending marker, and the periodic
// `sweepPendingThreadMessages` re-poll enqueues the follow-up for any pair
// whose run disappeared without draining (crash between terminal update and
// drain, or an API-side queued cancel that never reached the worker).
//
// Race freedom comes from a transaction-scoped advisory lock keyed on
// (agentId, principalUserId, threadId) taken by BOTH the claim side (orchestrate.decide reply,
// trigger fire, mailbox delivery, API trigger dispatch) and the drain side
// inside the same transaction as the run/pending writes: a claim either sees
// the run still active (and pends, so the pending row precedes any drain
// check) or sees it terminal (and claims the slot itself). DeepWater/
// product-handoff runs keep their own stricter invariants and never touch this
// module.
//
// Batch ordering caveat: arrival order is read from `messages.created_at`,
// which is `timestamp(3)`, so messages that arrive within the same millisecond
// tie and fall back to the pending row's `seq` — the order concurrent claims
// happened to record their markers, which need not be arrival order. Accepted:
// every pended message is loaded into the follow-up as thread history either
// way, and the only thing the tie can reorder is which of two same-millisecond
// messages is treated as "latest" for the prompt and `triggerMessageId`.
//
// An ordinary batched follow-up loads pended `user`/`assistant` messages as
// thread history. Hidden kickoffs are excluded from that history. Each trigger
// delivery keeps its prompt, actor context and delivery link in its own run.
// Other hidden kickoffs also need that separation:
// - a peer-delegation brief keeps its original human authority and disclosure
//   lineage, so it never inherits another brief's;
// - a task-set delivery keeps its owner's identity and its `task-set:<id>`
//   correlation, and its completed-result notice actually reaches the model;
// - a global-agent brief (`agent_handoff`, or the Designer's "Continue in
//   chat") keeps the brief the person was handed over with, rather than losing
//   it behind their next message in the same DM;
// - any other mailbox delivery — a plan or workflow step's mail, or mail sent
//   through `POST /api/v1/comms/mailbox` — keeps its body, which is its whole prompt;
// - a ticket-work wake (`ticket.work`) keeps the facts rebuilt from its work
//   record, and runs as the agent with no effective user, so a person's
//   message is never consumed by a run that acts as the agent and may hold a
//   machine binding;
// - a `check_back_in` reminder outside ticket work (`agent.reminder`) wakes
//   the agent as itself with no effective user, so it never runs a person's
//   message under the agent's authority, and a person's later message never
//   re-arms their identity for the reminder;
// - a DeepWater delivery wake wakes the agent for one research, under the
//   identity of the person who asked for it, so two wakes (or a wake and
//   another person's message) are never coalesced into one run;
// - a Clients reply wake wakes a channel's agent for a customer's message; it
//   acts as the agent, so no person's message in the conversation's thread is
//   ever consumed under its authority (meta-channel-agents.md §6).
// - a signed Sentry investigation keeps its exact issue, routed Bug and original
//   authorizer; combining several would lose all but the latest hidden payload.
// Each drains alone, with its durable hidden message as the prompt. A mailbox
// delivery's row also keeps `mailboxMessageId`, and its follow-up run is
// linked to the plan or workflow step the mail was sent for exactly as a
// direct mailbox claim's run is (`mailbox-delivery-run.ts`).

// Pending rows whose action purpose makes them drain alone. The purpose is
// already in the row's stored actor context, so no column marks it.
// `promptOverride` also drains alone, but it means pinned classifier
// instructions, not a kickoff with its own requester.
const DRAINS_ALONE_PURPOSES: ReadonlySet<string> = new Set([
  'agent.peer_delegation',
  'sentry:issue',
  'document_changed', // Each review re-admits its own trigger and page receipt.
  TASK_SET_DELIVERY_PURPOSE,
  MAILBOX_DELIVERY_PURPOSE,
  GLOBAL_AGENT_BRIEF_PURPOSE,
  TICKET_WORK_PURPOSE,
  AGENT_REMINDER_PURPOSE,
  DEEP_WATER_DELIVERY_PURPOSE,
  CLIENTS_REPLY_PURPOSE,
  CLIENTS_SERVICE_PURPOSE,
  EMAIL_TRIGGER_REPLY_PURPOSE,
  'crm_record_watch',
  'agent-email.inbound',
])

/**
 * Whether a pending row of this purpose drains alone: the closed set above,
 * and every internal event's wake (docs/standards/internal-events.md) — it
 * runs as the agent with no person behind it, on the payload its kickoff
 * carries, so it is never folded under another row's identity. The catalogue
 * is read when the row drains, so an entry registered for this process counts.
 */
export const purposeDrainsAlone = (purpose: string | undefined): boolean =>
  purpose !== undefined && (DRAINS_ALONE_PURPOSES.has(purpose) || isInternalEventPurpose(purpose))

// Drain the oldest consecutive ordinary pending messages into one follow-up,
// or drain the oldest row alone when it has its own delivery or authority.
// The latest row of an ordinary batch drives the prompt, interactivity and
// actor context. Returns the follow-up run id, or null if the slot is busy
// or there are no pending messages.
export const drainPendingThreadMessages = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { agentId: string; principalUserId?: string; threadId: string; onlyMessageId?: string },
): Promise<string | null> => {
  // A card recovery drains just its committed answer in the transaction that releases the old run.
  return '$transaction' in prisma ? prisma.$transaction(drain) : drain(prisma)
  async function drain(tx: Prisma.TransactionClient) {
    await acquireThreadRunLock(tx, input.agentId, input.principalUserId, input.threadId)
    const active = await findActiveThreadRun(
      tx,
      input.agentId,
      input.principalUserId,
      input.threadId,
    )
    if (active) {
      return null
    }

    // Before any waiting row is written: a resume or a mailbox switched off
    // discards these same wakes meanwhile.
    if (!await lockSlotWakes(tx, input)) return null

    // Batch order is thread arrival order (the message's createdAt), not the
    // order concurrent decide jobs happened to record their pending markers;
    // seq is the deterministic tiebreaker.
    const readCandidates = () => tx.runThreadPendingMessage.findMany({
      where: {
        agentId: input.agentId,
        threadId: input.threadId,
        ...(input.onlyMessageId ? { messageId: input.onlyMessageId } : {}),
        ...runPrincipalWhere(input.principalUserId),
      },
      take: 64,
      orderBy: [{ message: { createdAt: 'asc' } }, { seq: 'asc' }],
      include: {
        message: { select: { content: true, role: true, metadata: true, clientMessageId: true, rootMessageId: true } },
        triggerDelivery: { select: { source: true, payload: true } },
        mailboxMessage: { select: { taskSetControllerDeliveryId: true } },
      },
    })
    let pendings: Awaited<ReturnType<typeof readCandidates>>
    do {
      const candidates = await readCandidates()
      if (candidates.length === 0) return null

      await bindRetainedConversationMessages(tx, candidates)
      const admissions = await readPendingRunAdmissions(tx, candidates.map(row => row.seq))
      const rejected = candidates.filter(row => !admissions.has(row.seq))
      if (rejected.length > 0) {
        // Keep the conversation history. Remove only its denied launch markers
        // so they cannot hold up a later eligible contributor.
        const standing = rejected.filter(row => row.triggerId && row.triggerDeliveryId).map(row => row.seq)
        if (standing.length > 0) await settleStalePendingTriggerDeliveries(tx, standing)
        await tx.runThreadPendingMessage.deleteMany({ where: { seq: { in: rejected.map(row => row.seq) } } })
      }
      pendings = []
      let withdrewAny = false
      for (const pending of candidates.filter(row => admissions.has(row.seq))) {
        const update = await filterPendingTicketQuestions(tx, pending)
        if (update === null) {
          withdrewAny = true
          continue
        }
        if (update) {
          pending.message.content = update.content
          // The database write contains only serializable ticket kickoff fields.
          pending.message.metadata = update.metadata as Prisma.JsonObject
          if (update.triggerDeliveryId !== undefined) pending.triggerDeliveryId = update.triggerDeliveryId
        }
        pendings.push(pending)
      }
      if (pendings.length === 0 && rejected.length === 0 && !withdrewAny) return null
    } while (pendings.length === 0)
    const first = pendings[0]!
    const isChat = (row: typeof first) => row.triggerDelivery?.source === 'explicit_human_start'
      && (row.triggerDelivery.payload as Prisma.JsonObject | null)?.['kind'] === 'conversation_message'
    const firstActor = AuthorizedActionContextSchema.parse(first.actorContext)
    const firstAloneIndex = pendings.findIndex((pending) => {
      const actor = AuthorizedActionContextSchema.parse(pending.actorContext)
      // A delivery keeps its own kickoff and authority. A parent run or credit
      // cap also belongs to one launch and cannot be inherited by a batch.
      if (isChat(pending) !== isChat(first) || (isChat(pending)
        && !matchesActorAuthorityReference(firstActor, actor))) return true
      // One run answers in one exchange: a message under another reply root
      // (another ticket's card, another reply thread, or the main chat) waits
      // for a run of its own, in arrival order.
      if (pending.message.rootMessageId !== first.message.rootMessageId) return true
      return Boolean((pending.triggerDeliveryId && !isChat(pending)) || pending.launchParentRunId
        || pending.promptOverride || pending.creditBudgetIntent)
        || purposeDrainsAlone(actor.actionContext.purpose)
    })
    // Preserve arrival order. Drain ordinary work before the first row that
    // drains alone as its usual batch; drain such a first row alone. Later
    // markers remain durable for the next terminal drain, rather than being
    // silently coalesced under a different requester's authority.
    const pendingBatch = firstAloneIndex < 0
      ? pendings
      : firstAloneIndex === 0
        ? [pendings[0]!]
        : pendings.slice(0, firstAloneIndex)
    const latest = pendingBatch[pendingBatch.length - 1]
    if (!latest) {
      return null
    }
    // A mailbox delivery drains alone, so when this row stands for one it is
    // the whole batch.
    const deliveryStep = latest.mailboxMessageId
      ? await loadMailboxDeliveryStep(tx, latest.mailboxMessageId)
      : null

    const thread = await tx.thread.findUniqueOrThrow({
      where: { id: input.threadId },
      select: { channel: { select: { organizationId: true } } },
    })

    // Keep the saved trigger reference when materializing a scheduled to-do.
    // Legacy pending rows without a delivery can still share a batch.
    const scheduledTemplates = [...pendingBatch.reduce((templates, pending) => {
      if (pending.todoTemplateId && pending.triggerId) {
        templates.set(pending.todoTemplateId, {
          templateId: pending.todoTemplateId,
          triggerId: pending.triggerId,
        })
      }
      return templates
    }, new Map<string, { templateId: string; triggerId: string }>()).values()]
    const scheduledKickoff = scheduledTemplates.length > 0
      ? await tx.message.create({
          data: {
            // The worker replaces this placeholder with the instance-pinned
            // checklist once the run has actually claimed its slot.
            content: 'Scheduled to-do kickoff pending materialization.',
            metadata: {
              todoScheduledKickoff: { todoTemplates: scheduledTemplates },
            } as Prisma.InputJsonValue,
            role: 'system',
            threadId: input.threadId,
          },
          select: { id: true },
        })
      : null

    const actorContext = AuthorizedActionContextSchema.parse(latest.actorContext)
    const ticketWorkId = actorContext.actionContext.purpose === TICKET_WORK_PURPOSE
      ? actorContext.actionContext.ticketWorkId : null
    if (actorContext.actionContext.purpose === TICKET_WORK_PURPOSE
      && (!ticketWorkId || actorContext.actor.actorType !== 'agent' || actorContext.actor.actorId !== input.agentId
        || actorContext.actionContext.effectiveUserId || !await findTicketWorkRunLineage(tx, {
          workId: ticketWorkId, agentId: input.agentId, threadId: input.threadId,
          organizationId: thread.channel.organizationId, triggerId: latest.triggerId,
          triggerDeliveryId: latest.triggerDeliveryId,
        }))) {
      await tx.runThreadPendingMessage.deleteMany({ where: { seq: { in: pendingBatch.map(row => row.seq) } } })
      return null
    }
    const run = await tx.run.create({
      data: {
        promptOverride: latest.promptOverride ?? null,
        agentId: input.agentId,
        ...(ticketWorkId ? { ticketWorkId } : {}),
        principalUserId: latest.principalUserId,
        threadId: input.threadId,
        // A batched follow-up whose kickoff is hidden still posts to the room
        // rather than threading under it — matching the direct claim path in
        // `agent-run-start.ts`. Without this, an unattended fire that lands
        // while the slot is busy replies under a `system` kickoff nobody can
        // see, and vanishes from the channel.
        //
        // Keyed on the kickoff's role, not on `triggerId`: a trigger fire was
        // the first path to write a hidden kickoff, but a board watcher's wake
        // is the second, and the rule was always "a hidden root cannot own a
        // reply". Structural either way — derived from the row, never content.
        replyPlacement:
          latest.replyPlacement ?? ((latest.triggerId && !isChat(latest)) || latest.message.role === 'system' ? 'channel' : null),
        status: 'pending',
        triggerMessageId: scheduledKickoff?.id ?? latest.messageId,
        triggerId: latest.triggerId ?? null,
        triggerDeliveryId: latest.triggerDeliveryId ?? null,
        launchParentRunId: latest.launchParentRunId ?? null,
        taskSetControllerDeliveryId: latest.mailboxMessage?.taskSetControllerDeliveryId ?? null,
        drainedMessageIds: pendingBatch.map(({ messageId }) => messageId),
        drainedTriggerDeliveryIds: [...new Set([
          ...pendingBatch.flatMap(({ triggerDeliveryId }) => triggerDeliveryId ? [triggerDeliveryId] : []),
          ...(latest.triggerDelivery?.source === 'internal_event' ? await drainedEventIds(tx, latest.seq) : []),
        ])],
      },
      select: { id: true },
    })
    // The exact receiving run survives removal of pending markers, including
    // legacy mailbox rows that were coalesced in one ordinary batch.
    for (const pending of pendingBatch) {
      if (!pending.mailboxMessageId) continue
      const previous = pending.message.metadata
      await tx.message.update({
        where: { id: pending.messageId },
        data: {
          clientMessageId: pending.message.clientMessageId ?? `mailbox:${pending.mailboxMessageId}`,
          metadata: {
            ...(previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {}),
            mailboxReplyRunId: run.id,
          },
        },
      })
    }
    const task = await tx.task.create({
      data: {
        agentId: input.agentId,
        organizationId: thread.channel.organizationId,
        purpose: (scheduledKickoff
          ? 'Scheduled to-do'
          : deliveryStep?.subject ?? latest.message.content).slice(0, 200),
        runId: run.id,
        status: 'inbox',
      },
      select: { id: true },
    })

    // A capped pending row drains alone, so its captured authorizer and exact
    // credit limit stay bound to the same physical/root run.
    const selectedCap = latest.creditBudgetIntent
      ? { intent: RunCreditBudgetIntentSchema.parse(latest.creditBudgetIntent),
        authorizer: AuthorizedActionContextSchema.parse(
          latest.creditBudgetAuthorizerContext) }
      : null
    const payload = RunExecuteJobPayloadSchema.parse({
      actorContext: withActionContext(actorContext, {
        agentId: parseAgentId(input.agentId),
        channelId: parseChannelId(latest.channelId),
        taskId: parseTaskId(task.id),
        threadId: parseThreadId(input.threadId),
      }),
      ...(selectedCap ? { creditBudgetIntent: selectedCap.intent,
        creditBudgetAuthorizerContext: selectedCap.authorizer } : {}),
      agentId: parseAgentId(input.agentId),
      ...(latest.principalUserId ? { principalUserId: latest.principalUserId } : {}),
      // Every message folded in, not only the latest: an executor
      // conversation lease carries into this run only when all of them are
      // its holder's own (`carryForwardExecutorBindings`).
      batchMessageIds: pendingBatch.map((pending) => pending.messageId),
      interactive: latest.interactive,
      ...(deliveryStep ? mailboxDeliveryRunSource(deliveryStep) : {}),
      ...(latest.promptOverride ? { promptOverride: latest.promptOverride } : {}),
      messageId: scheduledKickoff?.id ?? latest.messageId,
      runId: parseRunId(run.id),
      taskId: parseTaskId(task.id),
      threadId: parseThreadId(input.threadId),
    })
    // Keyed by the fresh run id so the follow-up enqueue never collides with
    // the per-message `run:<messageId>:<agentId>` keys of prior turns.
    await enqueueRunExecution(tx, payload, `run:batch:${run.id}`, latest.seq)
    if (latest.triggerDeliveryId
      && actorContext.actionContext.purpose === 'agent-email.inbound') {
      await tx.agentTriggerDelivery.updateMany({
        where: { id: latest.triggerDeliveryId, status: 'pending', source: 'agent-mail' },
        data: { status: 'delivered', deliveredAt: new Date() },
      })
    }
    if (deliveryStep && latest.mailboxMessageId) {
      await recordMailboxDeliveryRun(tx, {
        agentId: input.agentId,
        mailboxMessageId: latest.mailboxMessageId,
        runId: run.id,
        step: deliveryStep,
        taskId: task.id,
      })
    }

    await tx.runThreadPendingMessage.deleteMany({
      where: { seq: { in: pendingBatch.map((pending) => pending.seq) } },
    })

    console.log(
      JSON.stringify({
        event: 'thread.pending.drained',
        agentId: input.agentId,
        threadId: input.threadId,
        runId: run.id,
        batchedMessages: pendingBatch.length,
      }),
    )
    return run.id
  }
}

// Terminal-path drain: a failure here must never turn an already-terminal run
// back into a failure — the sweep below is the backstop that retries.
export const drainPendingThreadMessagesBestEffort = async (
  prisma: PrismaClient,
  input: { agentId: string; principalUserId?: string; threadId: string },
): Promise<string | null> => {
  try {
    return await drainPendingThreadMessages(prisma, input)
  } catch (error) {
    console.error(
      '[worker] failed to drain pending thread messages',
      input.agentId,
      input.threadId,
      error,
    )
    return null
  }
}

// Restart-durability re-poll: find (agent, thread) pairs with pending rows but
// no in-flight run and drain each. Covers a worker crash between the terminal
// update and the drain, and an API-side cancel of a queued (never-executed)
// run, which no worker path ever observes.
export const sweepPendingThreadMessages = async (
  prisma: PrismaClient,
  input: { limit?: number } = {},
): Promise<number> => {
  const pairs = await prisma.$queryRaw<{
    agentId: string
    principalUserId: string | null
    threadId: string
  }[]>(
    Prisma.sql`
      SELECT p.agent_id AS "agentId",
             p.principal_user_id AS "principalUserId",
             p.thread_id AS "threadId"
      FROM run_thread_pending_messages p
      ${pendingRunAdmissionJoins}
      WHERE ${pendingRunSweepAdmission()} AND NOT EXISTS (
        SELECT 1 FROM runs r
        WHERE r.agent_id = p.agent_id
          AND r.thread_id = p.thread_id
          AND r.principal_user_id IS NOT DISTINCT FROM p.principal_user_id
          AND r.status IN ('pending', 'running', 'waiting_approval', 'waiting_input')
      )
      GROUP BY p.agent_id, p.principal_user_id, p.thread_id
      ORDER BY min(p.seq)
      LIMIT ${input.limit ?? 20}
    `,
  )

  let drained = 0
  for (const pair of pairs) {
    // Each slot has its own transaction. A failed one stays pending for the
    // next sweep and must not prevent the other slots from being checked.
    const runId = await drainPendingThreadMessagesBestEffort(prisma, {
      agentId: pair.agentId,
      ...(pair.principalUserId ? { principalUserId: pair.principalUserId } : {}),
      threadId: pair.threadId,
    })
    if (runId) drained += 1
  }
  return drained
}
