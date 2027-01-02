import { LOCAL_CLI_RECONNECTED_BEFORE_PICKUP } from '@nessie/runtime'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AgentReminderAuthorizationSchema,
  GoalMetadataSchema, goalView,
  type AgentReminderAuthorization,
  AGENT_REMINDER_NOTE_ACCEPTED_CHARS,
  AGENT_REMINDER_NOTE_MAX_CHARS,
  AGENT_REMINDER_PENDING_PER_THREAD,
  CHECK_BACK_IN_MINUTES,
  TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES,
  TICKET_WORK_CHECK_BACK_MAX_MINUTES,
  TICKET_WORK_IDLE_REVIEW_CHECK_BACK_MINUTES,
  TICKET_WORK_LIVE_STATUSES,
} from '@nessie/schemas'

import {
  acknowledgeRecoveredImportPeers,
  archiveRetirementOwnerCheckSql,
  archivedUnsettledLinkSql,
  isIdleSettledReviewWork,
  isIdleWaitingTicketWork,
  supersededWriterSql,
  transferredPullWriterSql,
  type TicketWorkIdleBackoffKind,
} from './ticket-work-reminder-policy.js'
import { writeTicketWorkThreadRow } from './ticket-work-thread.js'

export {
  archiveRetirementOwnerCheckSql,
  archivedUnsettledLinkSql,
  isIdleSettledReviewWork,
  isIdleWaitingTicketWork,
  supersededWriterSql,
  transferredPullWriterSql,
  type TicketWorkIdleBackoffKind,
}

/**
 * `check_back_in` reminders (docs/standards/ticket-work.md → "Reminders, the
 * quiet wake and the sweep"). A reminder is its own row, never a
 * `schedule_task` trigger: those run as their creator, and a reminder wakes
 * the agent as itself.
 *
 * - **In ticket work** a record holds one pending reminder; a new one replaces
 *   it (`replaced`), under the record's row lock, so two calls racing cannot
 *   leave two. It fires as the record's `reminder` wake, and ends with it.
 * - **Outside ticket work** it wakes the agent in the same conversation with
 *   nobody behind the run. It is refused in a system conversation (a Personal
 *   Assistant, Agent Designer or other system agent's DM) and while the run
 *   speaks for a person in a shared room, because a reminder there would wake
 *   without the person the conversation belongs to — or re-arm them. At most
 *   `AGENT_REMINDER_PENDING_PER_THREAD` of the agent's reminders wait in one
 *   conversation, so a self-wake cannot multiply; no count per day refuses a
 *   check-back.
 */

export type AgentReminderSetInput = {
  agentId: string
  threadId: string
  runId: string | null
  minutes: number
  note: string
  /** The run's own ticket work record, when it is a `ticket.work` run. */
  workId: string | null
  /** The person a Personal Assistant presence speaks for in a shared room. */
  principalUserId?: string | null
  /** Captured by the admitted server tool context, never model input. */
  authorizationOrigin?: AgentReminderAuthorization
  now?: Date
}

export type AgentReminderSetResult =
  | { ok: true; reminder: { id: string; dueAt: Date; note: string }; replaced: boolean; minutes: number }
  | { ok: false; refusal: string }

const refuse = (refusal: string): AgentReminderSetResult => ({ ok: false, refusal })

export const CHECK_BACK_IN_RANGE_REFUSAL = (given: unknown): string =>
  `minutes must be a whole number from ${CHECK_BACK_IN_MINUTES.min} to ${CHECK_BACK_IN_MINUTES.max}; `
  + `you gave ${JSON.stringify(given)}. Pick the nearest one in range.`

const inRange = (minutes: number): boolean =>
  Number.isInteger(minutes) && minutes >= CHECK_BACK_IN_MINUTES.min && minutes <= CHECK_BACK_IN_MINUTES.max

const setTicketWorkReminder = async (
  tx: Prisma.TransactionClient,
  input: AgentReminderSetInput & { workId: string; now: Date; note: string },
): Promise<AgentReminderSetResult> => {
  // The record's own row lock: a second call for the same record waits here
  // and then replaces this one's reminder, never sits beside it.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_ticket_work WHERE id = ${input.workId}::uuid FOR UPDATE`)
  const work = await tx.agentTicketWork.findUnique({
    where: { id: input.workId },
    select: { agentId: true, threadId: true, status: true },
  })
  if (!work || work.agentId !== input.agentId || work.threadId !== input.threadId) {
    return refuse('This run\'s ticket work is not in this conversation, so a reminder here would wake nothing.')
  }
  if (!(TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)) {
    return refuse('This ticket\'s work has ended, so there is nothing to check back on.')
  }
  // Parked work waits for the people reviewing it, not for a clock.
  if (work.status === 'parked') {
    return refuse('This ticket is in review, so its work waits for people: a person moving it back into a '
      + 'start-work column wakes you. There is no need for a reminder.')
  }
  // Active work is checked at least hourly; settled Review tickets and cleanly
  // idle tickets blocked on open prerequisites or awaiting a human answer may
  // schedule up to CHECK_BACK_IN_MINUTES.max.
  const idleKind = await isIdleWaitingTicketWork(tx, input.workId, input.now)
  let minutes = idleKind ? input.minutes : Math.min(input.minutes, TICKET_WORK_CHECK_BACK_MAX_MINUTES)
  // An actively working T3 writer wakes this ticket automatically when its
  // turn ends or after 15m of quiet; raise short busy-poll check-backs to the
  // safety-net floor.
  if (minutes < TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES) {
    const runningWriters = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT dw.id::text AS id
      FROM dev_ticket_writers dw
      JOIN dev_thread_links l ON l.id = dw.id
      WHERE dw.work_id = ${input.workId}::uuid
        AND dw.released_at IS NULL
        AND dw.withdrawn_at IS NULL
        AND l.state IN ('starting', 'working')
      LIMIT 1
    `)
    if (runningWriters.length > 0) {
      minutes = TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES
    }
  }
  const dueAt = new Date(input.now.getTime() + minutes * 60_000)
  const { count } = await tx.agentReminder.updateMany({
    where: { workId: input.workId, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'replaced' },
  })
  const reminder = await tx.agentReminder.create({
    data: {
      agentId: input.agentId,
      threadId: input.threadId,
      workId: input.workId,
      dueAt,
      note: input.note,
      createdByRunId: input.runId,
    },
    select: { id: true, dueAt: true, note: true },
  })
  return { ok: true, reminder, replaced: count > 0, minutes }
}

/**
 * Why the agent cannot be woken in this conversation with nobody behind the
 * run, or null when it can. Asked when a reminder is set and again when it
 * fires: the room may have changed in between.
 */
export const agentReminderThreadRefusal = async (
  tx: Pick<Prisma.TransactionClient, 'thread' | 'agentBinding'>,
  input: { agentId: string; threadId: string },
): Promise<string | null> => {
  const thread = await tx.thread.findUnique({
    where: { id: input.threadId },
    select: {
      channel: { select: { id: true, deletedAt: true, archivedAt: true, systemChannelType: true } },
    },
  })
  const channel = thread?.channel
  if (!channel || channel.deletedAt || channel.archivedAt) {
    return 'This conversation is gone or archived, so a reminder here would wake nobody.'
  }
  if (channel.systemChannelType) {
    return 'check_back_in is refused in a direct conversation with the Personal Assistant, the Agent Designer '
      + 'or another system agent: a reminder there would wake without the person the conversation belongs to.'
  }
  const bound = await tx.agentBinding.count({
    where: { agentId: input.agentId, channelId: channel.id, principalUserId: null },
  })
  return bound === 0 ? 'You are no longer in this conversation\'s channel, so a reminder here would wake nothing.' : null
}

const setConversationReminder = async (
  tx: Prisma.TransactionClient,
  input: AgentReminderSetInput & { dueAt: Date; note: string },
): Promise<AgentReminderSetResult> => {
  if (input.principalUserId) {
    return refuse('check_back_in is refused while you speak for a person in this room: '
      + 'the reminder would wake without them.')
  }
  const authorization = AgentReminderAuthorizationSchema.safeParse(input.authorizationOrigin)
  if (!authorization.success || authorization.data.kind !== 'human') {
    return refuse('This reminder needs a verified person to authorize its wake.')
  }
  const refusal = await agentReminderThreadRefusal(tx, input)
  if (refusal) return refuse(refusal)
  // One agent's reminders are counted under one lock, so two calls cannot
  // both take the last place.
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-reminders:${input.agentId}`}, 0))`,
  )
  const pending = await tx.agentReminder.count({
    where: { agentId: input.agentId, threadId: input.threadId, workId: null, status: 'pending' },
  })
  if (pending >= AGENT_REMINDER_PENDING_PER_THREAD) {
    return refuse(`This conversation already holds ${pending} of your pending reminders, the most it may; `
      + 'let one fire before you set another.')
  }
  const reminder = await tx.agentReminder.create({
    data: {
      agentId: input.agentId,
      threadId: input.threadId,
      dueAt: input.dueAt,
      note: input.note,
      createdByRunId: input.runId,
      authorizationOrigin: authorization.data as Prisma.InputJsonValue,
    },
    select: { id: true, dueAt: true, note: true },
  })
  const thread = await tx.thread.findUniqueOrThrow({
    where: { id: input.threadId }, select: { channelId: true },
  })
  await tx.agentTrigger.create({ data: {
    managedSourceKey: `agent-reminder:${reminder.id}`, type: 'event', agentId: input.agentId,
    targetChannelId: thread.channelId, targetThreadId: input.threadId,
  } })
  return { ok: true, reminder, replaced: false, minutes: input.minutes }
}

export const setAgentReminder = async (
  prisma: PrismaClient,
  input: AgentReminderSetInput,
  transaction?: Prisma.TransactionClient,
): Promise<AgentReminderSetResult> => {
  if (!inRange(input.minutes)) return refuse(CHECK_BACK_IN_RANGE_REFUSAL(input.minutes))
  const note = input.note.trim()
  if (!note) return refuse('Say in a few words what you are waiting for, as note ("waiting for CI").')
  if (note.length > AGENT_REMINDER_NOTE_ACCEPTED_CHARS) {
    return refuse(`Keep note to ${AGENT_REMINDER_NOTE_MAX_CHARS} characters: it is a few lines on the ticket, not a plan.`)
  }
  const now = input.now ?? new Date()
  const dueAt = new Date(now.getTime() + input.minutes * 60_000)
  const write = (tx: Prisma.TransactionClient) => (input.workId
    ? setTicketWorkReminder(tx, { ...input, workId: input.workId, now, note })
    : setConversationReminder(tx, { ...input, dueAt, note }))
  return transaction ? write(transaction) : prisma.$transaction(write)
}

/** The note on the reminder a run gets when it ends live work without one. */
export const TICKET_WORK_HOURLY_CHECK_NOTE = 'Hourly progress check: the ticket is still yours.'

/** Idle scheduling is not evidence of settlement. Old automatic notes may still be queued. */
export const LEGACY_IDLE_REVIEW_CHECK_NOTE = 'Scheduled review check: the ticket is still in Review with its coding session settled.'
export const TICKET_WORK_IDLE_REVIEW_CHECK_NOTE = 'Review check. Verify outstanding work and session receipts before Done.'

export const ticketReminderNote = (reminder: { automaticCheck: boolean; note: string }): string =>
  reminder.automaticCheck && reminder.note === LEGACY_IDLE_REVIEW_CHECK_NOTE
    ? TICKET_WORK_IDLE_REVIEW_CHECK_NOTE : reminder.note

/** The note on the longer fallback reminder for cleanly idle tickets blocked on prerequisites or awaiting an answer. */
export const TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE =
  'Scheduled blocked check: the ticket is waiting on open prerequisites or an answer while its coding session is idle.'

/** The one-shot note when a peer Computer that blocked import verification recovers. */
export const TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE =
  'A sibling Computer that blocked import verification recovered. '
  + 'Read imports:true on the released session to confirm no unsettled copies remain.'

const withImportPeerRecoveredNote = (existing: string): string => {
  if (existing.includes(TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE)) return existing
  const trimmed = existing.trim()
  const prefix = `${TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE} `
  const room = Math.max(0, AGENT_REMINDER_NOTE_MAX_CHARS - prefix.length)
  return trimmed && room > 0 ? `${prefix}${trimmed.slice(0, room)}` : TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE
}

/** A fresh status check may reacquire authority. The failed run and its prompt never replay.
 * Bound reconnect flapping to one early check per failure streak. */
async function reconnectCheck(tx: Prisma.TransactionClient, input: {
  workId: string; runId: string | null; agentId: string; threadId: string; now: Date
}) {
  const [last, prior] = await tx.run.findMany({
    where: { ticketWorkId: input.workId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 2,
    select: { id: true, status: true, cancelRequestedAt: true, agentId: true, threadId: true },
  })
  if (last?.status !== 'failed' || last.cancelRequestedAt || prior?.status === 'failed'
    || last.agentId !== input.agentId || last.threadId !== input.threadId
    || (input.runId && last.id !== input.runId)) return null
  const attempt = await tx.localInferenceAttempt.findFirst({
    where: { runId: last.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, state: true, failureReason: true, leasedAt: true, acceptedAt: true, firstFrameAt: true,
      terminalAt: true, leaseExpiresAt: true,
      pollRequestId: true, resourceAdmissionId: true, dispatchFence: true, resultDigest: true },
  })
  if (attempt?.state !== 'failed' || attempt.failureReason !== LOCAL_CLI_RECONNECTED_BEFORE_PICKUP
    || attempt.dispatchFence !== 1 || attempt.pollRequestId || attempt.resourceAdmissionId
    || attempt.leasedAt || attempt.leaseExpiresAt || attempt.acceptedAt || attempt.firstFrameAt || attempt.resultDigest
    || !attempt.terminalAt || attempt.terminalAt > input.now
    || +input.now - +attempt.terminalAt > 5 * 60_000) return null
  if (!await tx.localInferenceAttempt.count({ where: { id: attempt.id, encryptedResult: null } })) return null
  // This is a scheduling decision under the work lock. The trigger still
  // rechecks the assignment, goal and authority when the reminder fires.
  const work = await tx.agentTicketWork.findFirst({
    where: { id: input.workId, status: 'active', endedAt: null, awaitingAnswerAt: null,
      task: { status: { in: ['in_progress', 'review'] } },
      trigger: { is: { agentId: input.agentId, enabled: true, status: 'active', retiredAt: null } } },
    select: { goalMetadata: true, deliveryReceipt: true },
  })
  if (!work) return null
  const receipt = work.deliveryReceipt
  if (receipt !== null && (typeof receipt !== 'object' || Array.isArray(receipt) || 'hold' in receipt)) return null
  if (work.goalMetadata != null) {
    const goal = GoalMetadataSchema.safeParse(work.goalMetadata)
    if (!goal.success || goal.data.pausedAt
      || goalView({ kind: 'ticket_work', id: input.workId }, 'active', goal.data).state !== 'active') return null
  }
  const handled = await tx.agentReminder.findFirst({
    where: { workId: input.workId, OR: [
      { createdByRunId: last.id, automaticCheck: false },
      { firedAt: { gte: attempt.terminalAt } },
    ] }, select: { id: true },
  })
  return handled ? null : last.id
}

/**
 * A `ticket.work` run that leaves live, unparked work with no pending
 * reminder gets one within `TICKET_WORK_CHECK_BACK_MAX_MINUTES`, so an assigned
 * ticket is never left unchecked for more than an hour — a coding session that
 * hangs, CI that never reports, an agent that forgot to set one. Returns
 * whether it set one. Never fails the run it follows.
 */
export const ensureTicketWorkCheckBack = async (
  prisma: PrismaClient,
  input: { workId: string; runId: string | null; now?: Date },
): Promise<boolean> => prisma.$transaction(async (tx) => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_ticket_work WHERE id = ${input.workId}::uuid FOR UPDATE`)
  const work = await tx.agentTicketWork.findUnique({
    where: { id: input.workId },
    select: { agentId: true, threadId: true, status: true,
      reminders: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1,
        select: { cancelledReason: true, createdByRunId: true } } },
  })
  if (!work?.threadId || work.status === 'parked'
    || !(TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)) return false
  const pending = await tx.agentReminder.findFirst({ where: { workId: input.workId, status: 'pending' } })
  const last = work.reminders[0]
  if (!pending && last?.cancelledReason === 'person' && (!input.runId || last.createdByRunId === input.runId)) {
    return false
  }
  const now = input.now ?? new Date()
  const recover = work.status === 'active'
    && await reconnectCheck(tx, { workId: input.workId, runId: input.runId, agentId: work.agentId,
      threadId: work.threadId, now })
  const idleKind = recover ? null : await isIdleWaitingTicketWork(tx, input.workId, now)
  const fallbackNote = idleKind === 'idle_review'
    ? TICKET_WORK_IDLE_REVIEW_CHECK_NOTE
    : idleKind === 'blocked_idle'
      ? TICKET_WORK_BLOCKED_IDLE_CHECK_NOTE
      : TICKET_WORK_HOURLY_CHECK_NOTE
  const hourlyDueAt = new Date(+now + TICKET_WORK_CHECK_BACK_MAX_MINUTES * 60_000)
  if (pending) {
    if (recover && pending.automaticCheck) {
      const dueAt = pending.dueAt < new Date(+now + 60_000) ? pending.dueAt : new Date(+now + 60_000)
      const advanced = await tx.agentReminder.updateMany({
        where: { id: pending.id, status: 'pending', automaticCheck: true, dueAt: pending.dueAt },
        data: {
          automaticCheck: false, dueAt, createdByRunId: recover,
          note: 'The Computer reconnected before pickup. Check current ticket, session and PR status before acting. '
            + 'Verify prior effects and never repeat an action on a missing reply alone.',
        },
      })
      return advanced.count === 1
    }
    // Work left idle-waiting state (e.g. unblocked, answered, peer recovered, or active writer resumed):
    // pull any >60m pending reminder back inside the hourly safety net, and ensure a one-shot
    // peer-recovery instruction is carried on either automatic or agent-set reminders.
    if (!recover && !idleKind) {
      const peerRecovered = await acknowledgeRecoveredImportPeers(tx, input.workId, now)
      if (pending.dueAt > hourlyDueAt || peerRecovered) {
        const dueAt = pending.dueAt > hourlyDueAt ? hourlyDueAt : pending.dueAt
        const note = peerRecovered
          ? (pending.automaticCheck
            ? TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE
            : withImportPeerRecoveredNote(pending.note))
          : (pending.automaticCheck ? TICKET_WORK_HOURLY_CHECK_NOTE : pending.note)
        const updated = await tx.agentReminder.updateMany({
          where: { id: pending.id, status: 'pending', dueAt: pending.dueAt, note: pending.note },
          data: { dueAt, note },
        })
        return updated.count === 1
      }
      // When a live run just completed (e.g. t3_request or follow wake), slide any older
      // automatic hourly safety-net check forward to a full 60m from now instead of letting
      // a stale automatic reminder fire minutes after the agent already inspected the ticket.
      if (input.runId && pending.automaticCheck && pending.note === TICKET_WORK_HOURLY_CHECK_NOTE
        && pending.dueAt < hourlyDueAt && pending.createdByRunId !== input.runId) {
        const run = await tx.run.findUnique({ where: { id: input.runId }, select: { status: true } })
        if (run?.status === 'running' || run?.status === 'completed') {
          const updated = await tx.agentReminder.updateMany({
            where: { id: pending.id, status: 'pending', automaticCheck: true, dueAt: pending.dueAt, note: pending.note },
            data: { dueAt: hourlyDueAt, createdByRunId: input.runId },
          })
          return updated.count === 1
        }
      }
    }
    // Refresh the automatic fallback note (and slide its due time out to the 12h idle window
    // after a completed run) when entering or switching between idle_review and blocked_idle,
    // without overwriting a pending one-shot import-peer recovery instruction.
    if (!recover && idleKind && pending.automaticCheck
      && pending.note !== TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE) {
      const idleDueAt = new Date(+now + TICKET_WORK_IDLE_REVIEW_CHECK_BACK_MINUTES * 60_000)
      const maySlideIdle = Boolean(input.runId && pending.dueAt < idleDueAt && pending.createdByRunId !== input.runId)
      const idleRun = maySlideIdle
        ? await tx.run.findUnique({ where: { id: input.runId! }, select: { status: true } }) : null
      const slideIdle = idleRun?.status === 'running' || idleRun?.status === 'completed'
      if (pending.note !== fallbackNote || slideIdle) {
        await tx.agentReminder.updateMany({
          where: { id: pending.id, status: 'pending', automaticCheck: true, note: pending.note, dueAt: pending.dueAt },
          data: {
            note: fallbackNote,
            ...(slideIdle ? { dueAt: idleDueAt, createdByRunId: input.runId } : {}),
          },
        })
      }
    }
    return false
  }
  const peerRecovered = !recover && !idleKind && await acknowledgeRecoveredImportPeers(tx, input.workId, now)
  const fallbackMinutes = idleKind
    ? TICKET_WORK_IDLE_REVIEW_CHECK_BACK_MINUTES
    : TICKET_WORK_CHECK_BACK_MAX_MINUTES
  const check = recover ? {
    automaticCheck: false, dueAt: new Date(+now + 60_000), createdByRunId: recover,
    note: 'The Computer reconnected before pickup. Check current ticket, session and PR status before acting. '
      + 'Verify prior effects and never repeat an action on a missing reply alone.',
  } : {
    automaticCheck: true, dueAt: new Date(+now + fallbackMinutes * 60_000),
    note: peerRecovered ? TICKET_WORK_IMPORT_PEER_RECOVERED_NOTE : fallbackNote,
    createdByRunId: input.runId,
  }
  await tx.agentReminder.create({
    data: {
      agentId: work.agentId,
      threadId: work.threadId,
      workId: input.workId,
      ...check,
    },
  })
  return true
})

/**
 * A person pressed Cancel on the ticket's chip. The caller checked that they
 * can edit the board; the reminder must be pending and belong to live work on
 * this ticket. The work thread says who cancelled it, in the same
 * transaction, so the agent's quiet is never unexplained. Returns the
 * cancelled reminder's work record, or null when nothing was pending.
 */
export const cancelTicketWorkReminder = async (
  prisma: PrismaClient,
  input: { taskId: string; reminderId: string; byUserId: string },
): Promise<{ workId: string } | null> => prisma.$transaction(async (tx) => {
  const reminder = await tx.agentReminder.findFirst({
    where: {
      id: input.reminderId,
      status: 'pending',
      work: { taskId: input.taskId, status: { in: [...TICKET_WORK_LIVE_STATUSES] },
        agent: { OR: [{ visibility: { not: 'private' } },
          { visibility: 'private', ownerUserId: input.byUserId, deletedAt: null }] } },
    },
    select: { workId: true, threadId: true },
  })
  if (!reminder?.workId) return null
  const { count } = await tx.agentReminder.updateMany({
    where: { id: input.reminderId, status: 'pending' },
    data: { status: 'cancelled', cancelledReason: 'person' },
  })
  if (count === 0) return null
  const person = await tx.user.findUnique({ where: { id: input.byUserId }, select: { displayName: true } })
  await writeTicketWorkThreadRow(tx, {
    threadId: reminder.threadId,
    event: {
      kind: 'reminder_cancelled',
      workId: reminder.workId,
      reminderId: input.reminderId,
      summary: `${person?.displayName ?? 'A person'} cancelled the agent's reminder`,
    },
  })
  return { workId: reminder.workId }
})
