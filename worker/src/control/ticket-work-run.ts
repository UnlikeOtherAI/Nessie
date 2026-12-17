import type { Prisma, PrismaClient } from '@prisma/client'
import {
  closeTicketWorkQuestion, recordTicketWorkActivity, syncTicketWorkClock, writeTicketWorkThreadRow,
} from '@nessie/executor-manage'
import {
  AuthorizedActionContextSchema, GoalMetadataSchema, goalView, HumanAuthorizationOriginSchema,
  TICKET_WORK_PURPOSE,
  TicketWorkKickoffMetadataSchema,
  withActionContext,
  type TicketWorkKickoffEvent,
  type TicketWorkKickoffMetadata,
} from '@nessie/schemas'
import { lockGoal } from '@nessie/team-admin'
import { insertMessageBasis } from '@nessie/runtime'
import { channelRoomTeamId } from '@nessie/db'

import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { loadTicketWorkKickoffFacts, renderTicketWorkKickoff } from './ticket-work-kickoff.js'
import type { DescribedWakeEvent } from './ticket-work-events.js'
import { claimThreadRunOrPend, lockThreadRunSlot } from '../run/thread-serialization.js'

/**
 * `queueTicketWorkRun`: one wake of a ticket's work record as a `ticket.work`
 * run in the record's own thread (docs/standards/ticket-work.md → "A
 * `ticket.work` run acts as the agent"). Called inside the transaction that
 * writes the wake's delivery, so a delivery never claims a run that did not
 * commit; the caller records a throw as a failed, retryable delivery through
 * `recordTriggerRunFailure`, exactly as `queueTriggerRun` does.
 *
 * - The run acts as the agent: `actorType: 'agent'`, no effective user,
 *   `interactive: false`, purpose `ticket.work`, and the record's id in
 *   `actionContext.ticketWorkId` for run setup to admit its ticket tools by.
 * - Its kickoff is a `system` message rebuilt from the record: why it was
 *   woken, the state, and the trigger's instructions — here, and again when
 *   its run starts (`resolveTicketWorkKickoffPrompt`), because a kickoff that
 *   pended while the ticket moved on must not tell the run a state that is
 *   gone.
 * - **Pending wakes for the same record coalesce when they are enqueued.**
 *   Under the thread's claim/drain lock, a wake for a record whose kickoff is
 *   still pending folds its event into that kickoff instead of adding a
 *   second, so the one run that drains lists every event in order.
 *   Every other purpose still drains alone.
 * - Every wake, folded or not, writes one compact thread row
 *   (`metadata.ticketWorkEvent`) naming why the agent woke.
 */

export type TicketWorkRunTarget = {
  work: { id: string; taskId: string; projectId: string; threadId: string }
  trigger: { id: string; agentId: string; organizationId: string; config: unknown }
  event: DescribedWakeEvent
  deliveryId: string
  /** The independent source rule, when a document delivery wakes this work. */
  deliveryTriggerId?: string
  answerQuestion?: boolean
  resumeParked?: boolean
  by?: string | null
}

export type TicketWorkRunOutcome =
  | { kind: 'started' | 'pended'; messageId: string }
  | { kind: 'folded'; messageId: string }
  | { kind: 'suppressed'; reason: 'goal_suspended' }

/** A thread row: compact, and never ticket text. Shared with the work lifecycle writer. */
export { writeTicketWorkThreadRow }


type PendingKickoff = { content: string; messageId: string; metadata: Prisma.JsonValue }

/** The kickoff still pending for this record in its thread, if there is one. */
export const findPendingKickoff = async (
  tx: Prisma.TransactionClient,
  input: { agentId: string; threadId: string; workId: string; replyRootMessageId?: string; triggerId?: string },
): Promise<PendingKickoff | null> => {
  const pendings = await tx.runThreadPendingMessage.findMany({
    where: { agentId: input.agentId, threadId: input.threadId, principalUserId: null, triggerId: input.triggerId,
      message: { rootMessageId: input.replyRootMessageId ?? null } },
    orderBy: { seq: 'asc' },
    select: { messageId: true, actorContext: true, message: { select: { content: true, metadata: true } } },
  })
  for (const pending of pendings) {
    const context = AuthorizedActionContextSchema.safeParse(pending.actorContext)
    if (
      context.success
      && context.data.actionContext.purpose === TICKET_WORK_PURPOSE
      && context.data.actionContext.ticketWorkId === input.workId
    ) {
      return { messageId: pending.messageId, metadata: pending.message.metadata, content: pending.message.content }
    }
  }
  return null
}

export const kickoffMetadata = (metadata: Prisma.JsonValue | null): TicketWorkKickoffMetadata | null => {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {}
  const parsed = TicketWorkKickoffMetadataSchema.safeParse((record as Record<string, unknown>)['ticketWorkKickoff'])
  return parsed.success ? parsed.data : null
}

const kickoffEvents = (metadata: Prisma.JsonValue): TicketWorkKickoffEvent[] =>
  kickoffMetadata(metadata)?.events ?? []

/** The wakes whose kickoff leaves the agent knowing the description as it is now. */
const SHOWS_DESCRIPTION: ReadonlySet<string> = new Set(['pickup', 'dequeued', 'ticket_description_changed'])

/**
 * The description as this record's agent last saw it: the newest of its
 * kickoffs that recorded one (`detailSeen`), or undefined when none did — a
 * kickoff written before diffs were — so the change is told as its new text.
 */
export const loadDetailSeen = async (
  tx: Pick<Prisma.TransactionClient, 'message'>,
  work: { id: string; threadId: string },
): Promise<string | null | undefined> => {
  const kickoffs = await tx.message.findMany({
    where: { threadId: work.threadId, role: 'system', metadata: { path: ['ticketWorkKickoff', 'workId'], equals: work.id } },
    orderBy: { createdAt: 'desc' },
    // Bound this history read; newer kickoffs normally carry the latest description.
    take: 100,
    select: { metadata: true },
  })
  for (const kickoff of kickoffs) {
    const seen = kickoffMetadata(kickoff.metadata)?.detailSeen
    if (seen) return seen.text
  }
  return undefined
}

const kickoffEvent = (event: DescribedWakeEvent): TicketWorkKickoffEvent => ({
  reason: event.reason,
  at: event.at,
  text: event.text,
  ...(event.source ? { source: event.source } : {}),
  ...(event.by ? { by: event.by } : {}),
  ...(event.session ? { session: event.session } : {}),
})

/**
 * A kickoff as its run starts: rendered again from the record and its trigger
 * as they are now — the work may have ended, parked or resumed while the wake
 * waited behind another run — and written back, so the thread keeps what the
 * run was told. Null for any message that is not a kickoff of this agent's
 * work in this thread, which then runs on its own content.
 */
export const rerenderTicketWorkKickoff = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { messageId: string; metadata: Prisma.JsonValue | null; agentId: string; threadId: string },
): Promise<string | null> => {
  const record = input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata)
    ? input.metadata as Record<string, unknown>
    : {}
  const kickoff = TicketWorkKickoffMetadataSchema.safeParse(record['ticketWorkKickoff'])
  if (!kickoff.success) return null
  const work = await prisma.agentTicketWork.findFirst({
    where: { id: kickoff.data.workId, agentId: input.agentId, threadId: input.threadId },
    select: { wakeCount: true, trigger: { select: { config: true } } },
  })
  if (!work) return null
  const facts = await loadTicketWorkKickoffFacts(prisma, {
    workId: kickoff.data.workId,
    wakeNumber: kickoff.data.wakeNumber ?? work.wakeCount,
    trigger: { config: work.trigger?.config ?? null },
  })
  const content = renderTicketWorkKickoff(facts, kickoff.data.events)
  await prisma.message.update({ where: { id: input.messageId }, data: { content } })
  return content
}

// Call only under the Goal lock, with the proposed status after this wake.
export const goalAllowsTicketWake = (id: string, status: string, metadata: Prisma.JsonValue) =>
  !metadata || goalView({ kind: 'ticket_work', id }, status, GoalMetadataSchema.parse(metadata)).state === 'active'

export const queueTicketWorkRun = async (
  tx: Prisma.TransactionClient,
  input: TicketWorkRunTarget,
): Promise<TicketWorkRunOutcome> => {
  const { work, trigger } = input
  // Goal owner locks precede the thread lock, matching Stop and continuation.
  await lockGoal(tx, { kind: 'ticket_work', id: work.id })
  // The claim/drain lock next: the record's wake count and its pending
  // kickoff are then read consistently with every other wake and drain.
  await lockThreadRunSlot(tx, { agentId: trigger.agentId, threadId: work.threadId })
  const record = await tx.agentTicketWork.findUniqueOrThrow({
    where: { id: work.id },
    select: { wakeCount: true, status: true, goalMetadata: true, ownerOrigin: true },
  })
  // Evaluate the proposed resume without changing the record. In particular,
  // a pause or missing Goal evidence still wins over a human re-entry.
  const resume = input.resumeParked && record.status === 'parked'
  const status = resume ? 'active' : record.status
  if (!goalAllowsTicketWake(work.id, status, record.goalMetadata)) {
    return { kind: 'suppressed', reason: 'goal_suspended' }
  }
  if (resume) {
    await tx.agentTicketWork.update({ where: { id: work.id }, data: { status: 'active', stateReason: null } })
    await syncTicketWorkClock(tx, work.id, new Date())
    await recordTicketWorkActivity(tx, { by: input.by, eventType: 'work_resumed', status: 'active', reason: null,
      work: { ...work, agentId: trigger.agentId, triggerId: trigger.id } })
  }
  if (input.answerQuestion) await closeTicketWorkQuestion(tx, work.id)
  const touch = { lastWakeAt: new Date(), lastWakeReason: input.event.reason }
  // Build authorization cannot be carried into a shared ticket thread. Keep
  // the worker wake generic and omit its public activity row.
  const restrictedWake = input.event.reason === 'build_observed'
  const row = () => restrictedWake ? Promise.resolve() : writeTicketWorkThreadRow(tx, {
    threadId: work.threadId,
    event: {
      kind: 'woken', workId: work.id, reason: input.event.reason, summary: input.event.summary,
      ...(input.event.session
        ? { session: { sessionId: input.event.session.sessionId, turn: input.event.session.turn,
          ...(input.event.session.questionId ? { questionId: input.event.session.questionId } : {}) } }
        : {}),
    },
  })

  // What the agent will know the description as once this kickoff is read.
  const detailSeen = SHOWS_DESCRIPTION.has(input.event.reason)
    ? { text: (await tx.task.findUnique({ where: { id: work.taskId }, select: { detail: true } }))?.detail ?? null }
    : undefined

  const privateAgent = await tx.agent.findUnique({ where: { id: trigger.agentId }, select: { visibility: true } })
  const stampKickoff = (messageId: string) => insertMessageBasis(tx, {
    messageId, organizationId: trigger.organizationId,
    basis: [{ scopeType: 'project', scopeId: work.projectId },
      ...(privateAgent?.visibility === 'private' ? [{ scopeType: 'agent' as const, scopeId: trigger.agentId }] : [])],
  })

  // A reply to one list cannot fold into a kickoff that will answer a different root.
  const replyRootMessageId = input.event.replyRootMessageId
  const pending = !input.deliveryTriggerId && await findPendingKickoff(tx, {
    agentId: trigger.agentId, threadId: work.threadId, workId: work.id, replyRootMessageId, triggerId: trigger.id,
  })
  if (pending) {
    const events = [...kickoffEvents(pending.metadata), kickoffEvent(input.event)]
    const facts = await loadTicketWorkKickoffFacts(tx, { workId: work.id, wakeNumber: record.wakeCount, trigger })
    const seen = detailSeen ?? kickoffMetadata(pending.metadata)?.detailSeen
    await tx.message.update({
      where: { id: pending.messageId },
      data: {
        content: renderTicketWorkKickoff(facts, events),
        metadata: {
          ticketWorkKickoff: {
            workId: work.id, events, wakeNumber: record.wakeCount, ...(seen ? { detailSeen: seen } : {}),
          },
        } as Prisma.InputJsonValue,
      },
    })
    await stampKickoff(pending.messageId)
    await tx.agentTicketWork.update({ where: { id: work.id }, data: touch })
    await row()
    return { kind: 'folded', messageId: pending.messageId }
  }

  const wakeNumber = record.wakeCount + 1
  await tx.agentTicketWork.update({ where: { id: work.id }, data: { ...touch, wakeCount: wakeNumber } })
  await row()
  const events = [kickoffEvent(input.event)]
  const facts = await loadTicketWorkKickoffFacts(tx, { workId: work.id, wakeNumber, trigger })
  const content = renderTicketWorkKickoff(facts, events)
  const kickoff = await tx.message.create({
    data: {
      threadId: work.threadId,
      ...(replyRootMessageId ? { rootMessageId: replyRootMessageId } : {}),
      role: 'system',
      content,
      metadata: {
        ticketWorkKickoff: { workId: work.id, events, wakeNumber, ...(detailSeen ? { detailSeen } : {}) },
      } as Prisma.InputJsonValue,
    },
    select: { id: true },
  })

  await stampKickoff(kickoff.id)

  const thread = await tx.thread.findUniqueOrThrow({
    where: { id: work.threadId },
    select: { channelId: true, channel: { select: { teamId: true, project: { select: { teamId: true } } } } },
  })
  // As the agent, and never as a person: not the mover, not the trigger's
  // author, not a machine's owner (docs/standards/ticket-work.md).
  const authorizer = HumanAuthorizationOriginSchema.safeParse(record.ownerOrigin)
  const actorContext = withActionContext(buildAgentActorContext({
    ...(authorizer.success ? { authorizerOrigin: authorizer.data } : {}),
    agentId: trigger.agentId,
    channelId: thread.channelId,
    effectiveUserId: null,
    organizationId: trigger.organizationId,
    projectId: work.projectId,
    source: TICKET_WORK_PURPOSE,
    teamId: channelRoomTeamId(thread.channel),
    threadId: work.threadId,
  }), { ticketWorkId: work.id })

  const claim = await claimThreadRunOrPend(tx, {
    agentId: trigger.agentId,
    threadId: work.threadId,
    pending: {
      actorContext,
      channelId: thread.channelId,
      interactive: false,
      messageId: kickoff.id,
      replyPlacement: 'channel',
      triggerId: input.deliveryTriggerId ?? trigger.id,
      triggerDeliveryId: input.deliveryId,
    },
  })
  if (claim === 'claimed') {
    await startAgentRun(tx, {
      actorContext,
      agentId: trigger.agentId,
      channelId: thread.channelId,
      messageId: kickoff.id,
      organizationId: trigger.organizationId,
      purpose: `Ticket work${restrictedWake ? '' : ` (${input.event.reason})`}${facts.ticket.title ? `: ${facts.ticket.title}` : ''}`,
      threadId: work.threadId,
      triggerDeliveryId: input.deliveryId,
      triggerId: input.deliveryTriggerId ?? trigger.id,
    })
  }
  return { kind: claim === 'claimed' ? 'started' : 'pended', messageId: kickoff.id }
}
