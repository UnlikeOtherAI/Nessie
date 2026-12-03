import { Prisma } from '@prisma/client'
import { enqueueQueueJob, executorLocalMcpObservationIsFresh, TICKET_QUESTION_AWAITING_REPORT } from '@nessie/db'
import {
  codingSessionReportIsComplete,
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorLocalMcpReportSchema,
  TICKET_WORK_LIVE_STATUSES,
  TICKET_WORK_SESSION_TOPIC,
  type ExecutorCodingSessionSummary,
  type ExecutorLocalMcpReport,
  type TicketWorkSessionJobPayload,
} from '@nessie/schemas'

import { executorCodingSessionOwnerKey } from './executor-coding-session-owner.js'
import { EXECUTOR_HEARTBEAT_FRESHNESS_MS, executorHeartbeatCutoff } from './executor-liveness.js'
import { enqueueTicketWorkSweep } from './executor-standing-policy-pool.js'
import { ticketWorkSessionOriginsOf, ticketWorkSessionOwner } from './ticket-work-session-origins.js'
import { forgetTicketWorkSessionsInTransaction } from './ticket-work-session-release.js'

/**
 * The heartbeat's ticket-work intake (T5; docs/plans/2026-09-23-ticket-driven-agents/ticket-work.md
 * → "Session wakes (T5)"; docs/standards/ticket-work-machine-access.md). It runs inside the
 * heartbeat transaction, which already holds the machine's connection lock, so two reports of
 * one machine are never compared at once.
 *
 * **Only this machine's own tickets.** A report speaks for the machine that signed it, so it is
 * read only for the live records pinned to that machine in its organisation, and only for the
 * sessions recorded as started on that machine (`session_origins`) that it lists under their own
 * owner key (the author of the policy they were started under, the agent and the ticket's
 * context): another machine's report naming a record's session, or a session under any other
 * owner, wakes nothing and closes nothing.
 *
 * **Session wakes.** The previous and the new `codingSessions` are compared for those sessions,
 * and a `ticket-work.session` job is enqueued — idempotent on `session:<sessionId>:<turn>:<status>`,
 * so a repeated report wakes nothing twice — when:
 *
 * - the turn went up and the session is not `starting` or `working`. The turn a report shows
 *   ended is its `turn`, or the one before while a turn is still in progress, so a fast turn
 *   that began and ended between two reports (`waiting_for_input` turn 3, then turn 4) wakes
 *   exactly once, and a slow one (`working` turn 4, then `waiting_for_input` turn 4) too;
 * - it entered `interrupted` or `failed`, or reports itself `closed`;
 * - a previously listed session is missing from a complete report: closed. A partial scan may
 *   leave it out, so retain closure evidence on the work record until the machine can settle it.
 *   A report without the field infers nothing (`withLastKnownCodingSessions`).
 *
 * A closed session leaves the record's live set (`sessionIds`) at once, so the next kickoff's
 * state block and the ticket's coding tools never name it, and the pool dispatcher is enqueued:
 * the ticket's session quota on the machine has room again.
 *
 * **A machine back.** A machine reporting while a record waits for it (`waiting_machine`,
 * `machine_offline`) enqueues the sweep, which resumes that work with a `machine_back_online`
 * wake; and a machine coming online — offline or unheard-from before this heartbeat — enqueues it
 * when a live policy's queue waits on its pools. `claimExecutorConnection` calls the same enqueue
 * (`enqueueTicketWorkForMachineInTransaction`) when a claim brings an offline machine back.
 */

type WakingStatus = TicketWorkSessionJobPayload['status']

type SessionObservation = Pick<ExecutorCodingSessionSummary, 'sessionId' | 'status' | 'turn' | 'reason' | 'ticketQuestionId'>

/** The first turn of the session currently bound to the delivery review. */
export const isFirstTicketReviewTurn = (receipt: Prisma.JsonValue, wake: {
  sessionId: string; status: string; turn?: number
}): boolean => wake.status === 'waiting_for_input' && wake.turn === 1
  && receipt !== null && typeof receipt === 'object' && !Array.isArray(receipt)
  && receipt.reviewSessionId === wake.sessionId && typeof receipt.reviewKey === 'string'
  && typeof receipt.generation === 'string'

export type TicketWorkSessionWake = { questionId?: string; reason?: string; sessionId: string;
  status: WakingStatus; turn: number }

const IN_PROGRESS: ReadonlySet<string> = new Set(['starting', 'working'])

/** The newest turn a report shows ended: its `turn`, or the one before while a turn runs. */
const endedTurnOf = (summary: SessionObservation): number | null => {
  if (summary.turn === undefined) return null
  return IN_PROGRESS.has(summary.status) ? summary.turn - 1 : summary.turn
}

/**
 * Which of the named sessions wake, and which closed, from two reports' sessions. `next` is
 * null when the new report does not carry the field; `nextComplete` says whether the new list
 * could have held every session (it is below the row cap), which a caller that filtered it must
 * say from the whole list. Pure: the transaction below reads and writes around it.
 */
export const ticketWorkSessionWakes = (input: {
  named: ReadonlySet<string>
  next: readonly SessionObservation[] | null
  nextComplete: boolean
  observed: ReadonlyMap<string, number>
  previous: readonly SessionObservation[]
  previouslySeenOpen?: ReadonlyMap<string, number | null>
}): { closed: string[]; wakes: TicketWorkSessionWake[] } => {
  const closed: string[] = []
  const wakes: TicketWorkSessionWake[] = []
  if (input.next === null) return { closed, wakes }
  const before = new Map(input.previous.map((session) => [session.sessionId, session]))
  const after = new Map(input.next.map((session) => [session.sessionId, session]))
  const complete = input.nextComplete
  for (const sessionId of input.named) {
    const was = before.get(sessionId)
    const now = after.get(sessionId)
    const remembered = input.previouslySeenOpen?.get(sessionId)
    const lastKnownTurn = now?.turn ?? was?.turn ?? input.observed.get(sessionId) ?? 0
    if (!now) {
      // Only a session this machine listed can go missing from it, and only from a list
      // that could have held it.
      if (complete && (was ? was.status !== 'closed' : remembered !== undefined)) {
        closed.push(sessionId)
        wakes.push({ sessionId, status: 'closed', turn: was?.turn ?? remembered ?? lastKnownTurn })
      }
      continue
    }
    if (now.status === 'closed') {
      if (was?.status !== 'closed') {
        closed.push(sessionId)
        wakes.push({ sessionId, status: 'closed', turn: now.turn ?? was?.turn ?? remembered ?? lastKnownTurn })
      }
      continue
    }
    if (now.status === 'working' && now.ticketQuestionId && was?.ticketQuestionId !== now.ticketQuestionId) {
      wakes.push({ sessionId, status: 'working', questionId: now.ticketQuestionId, turn: lastKnownTurn })
    }
    if (IN_PROGRESS.has(now.status)) continue
    const baseline = (was ? endedTurnOf(was) : null) ?? input.observed.get(sessionId) ?? 0
    const turnEnded = now.turn !== undefined && now.turn > baseline
    const entered = was?.status !== now.status && (now.status === 'interrupted' || now.status === 'failed')
    if (turnEnded || entered) {
      wakes.push({
        sessionId,
        status: now.status as WakingStatus,
        turn: lastKnownTurn,
        ...(now.reason ? { reason: now.reason } : {}),
      })
    }
  }
  return { closed, wakes }
}

const numberMap = (value: Prisma.JsonValue | null | undefined): Map<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map()
  return new Map(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
}

type WakeTarget = { id: string; organizationId: string }

const enqueueSessionWakes = async (
  tx: Prisma.TransactionClient, record: WakeTarget, wakes: TicketWorkSessionWake[],
) => {
  for (const wake of wakes) {
    const payload: TicketWorkSessionJobPayload = { organizationId: record.organizationId, workId: record.id, ...wake }
    await enqueueQueueJob(tx, {
      idempotencyKey: `session:${wake.sessionId}:${wake.turn}:${wake.questionId ?? wake.status}`,
      payload,
      topic: TICKET_WORK_SESSION_TOPIC,
    })
  }
}

/** A report received before the launch receipt was never delivered to this work. */
export const wakeAdoptedTicketSession = async (tx: Prisma.TransactionClient,
  work: WakeTarget & { lastObservedTurn: Prisma.JsonValue }, session: SessionObservation) => {
  const { wakes } = ticketWorkSessionWakes({
    named: new Set([session.sessionId]), next: [session], nextComplete: false,
    observed: numberMap(work.lastObservedTurn), previous: [],
  })
  await enqueueSessionWakes(tx, work, wakes)
}

// A server-owned entry beside the origins. It carries no question or status and never enters localMcp.
const OMITTED_SESSIONS = 'heartbeatOmittedSessions'
const SESSION_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu
type OmittedSession = { ownerKey: string; observedAt: string; turn: number | null }

const omittedSessionsOf = (origins: Prisma.JsonValue): Record<string, OmittedSession> => {
  const entries = origins && typeof origins === 'object' && !Array.isArray(origins) ? origins[OMITTED_SESSIONS] : null
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return {}
  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, OmittedSession] => {
    const [, row] = entry
    return row !== null && typeof row === 'object' && !Array.isArray(row) && typeof row.ownerKey === 'string'
      && typeof row.observedAt === 'string' && (row.turn === null || typeof row.turn === 'number')
  }))
}

/** Merge this machine's changes, retaining evidence only for IDs still on the ticket. */
const saveOmittedSessions = async (
  tx: Prisma.TransactionClient, workId: string, added: Record<string, OmittedSession>, removed: string[],
): Promise<void> => {
  if (!removed.length && !Object.keys(added).length) return
  await tx.$executeRaw`
    UPDATE agent_ticket_work
    SET session_origins = (session_origins - ${OMITTED_SESSIONS}::text) || COALESCE((
      SELECT jsonb_build_object(${OMITTED_SESSIONS}::text, jsonb_object_agg(entry.key, entry.value))
      FROM jsonb_each((COALESCE(session_origins->${OMITTED_SESSIONS}::text, '{}'::jsonb) - ${removed}::text[])
        || ${JSON.stringify(added)}::jsonb) AS entry
      WHERE entry.key = ANY(session_ids)
      HAVING count(*) > 0
    ), '{}'::jsonb)
    WHERE id = ${workId}::uuid`
}

/** Transfer an admitted pre-ACK sighting so a later complete scan can release it by omission. */
export const retainAdoptedTicketSessionSighting = (tx: Prisma.TransactionClient, workId: string,
  session: { sessionId: string; ownerKey: string; observedAt: string; turn?: number }) =>
  saveOmittedSessions(tx, workId, {
    [session.sessionId]: { ownerKey: session.ownerKey, observedAt: session.observedAt, turn: session.turn ?? null },
  }, [])

/**
 * The report to store: this one, except that a bridge entry which did not carry its sessions —
 * its probe failed this time — keeps the sessions the last report that had them listed, with that
 * report's `observedAt`. Absent means not asked, never none, and the next report is compared with
 * what was last known; `liveTicketWorkSessions` reads the sessions as of when they were read.
 */
export const withLastKnownCodingSessions = (
  stored: unknown,
  next: ExecutorLocalMcpReport,
): ExecutorLocalMcpReport => {
  const bridge = next.find((status) => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  if (!bridge || bridge.codingSessions !== undefined) return next
  const last = ExecutorLocalMcpReportSchema.safeParse(stored).data
    ?.find((status) => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  if (last?.codingSessions === undefined) return next
  // The sessions keep the moment they were read: a session recorded since then is in no report yet.
  const carried = { ...bridge, codingSessions: last.codingSessions, observedAt: last.observedAt,
    ...(last.codingSessionsVerifiedComplete === undefined ? {}
      : { codingSessionsVerifiedComplete: last.codingSessionsVerifiedComplete }) }
  return next.map((status) => status === bridge ? carried : status)
}

const intakeSessionReport = async (
  tx: Prisma.TransactionClient,
  input: { executorId: string; localMcp: ExecutorLocalMcpReport; now: Date; previousLocalMcp: unknown },
): Promise<void> => {
  const bridge = input.localMcp.find(entry => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  if (bridge && bridge.codingSessions === undefined) return
  // An omitted bridge replaces the public snapshot. Save its prior sightings as with a partial scan.
  const next = bridge?.codingSessions ?? []
  const observedAt = bridge && Date.parse(bridge.observedAt)
  const freshBridge = bridge?.available && executorLocalMcpObservationIsFresh(observedAt, input.now)
  const nextComplete = codingSessionReportIsComplete(bridge)
  const previousBridge = ExecutorLocalMcpReportSchema.safeParse(input.previousLocalMcp).data
    ?.find(entry => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  const previous = previousBridge?.codingSessions ?? []
  // Relay first sightings and ticket starts use the server clock. Leave the signed heartbeat's
  // full clock-skew allowance between those timestamps and the machine's scan.
  const previousScanAt = previousBridge?.codingSessions === undefined
    ? -Infinity : Date.parse(previousBridge.observedAt)
  const historicalCutoff = nextComplete && observedAt !== undefined && observedAt > previousScanAt
    ? new Date(observedAt - EXECUTOR_HEARTBEAT_FRESHNESS_MS) : null
  const seen = new Set([...previous, ...next].map((session) => session.sessionId))
  if (seen.size === 0 && !nextComplete) return
  const listed = new Set(next.map(session => session.sessionId))
  const executor = await tx.executor.findUnique({ where: { id: input.executorId }, select: { organizationId: true } })
  if (!executor) return
  const records = await tx.agentTicketWork.findMany({
    where: {
      organizationId: executor.organizationId,
      OR: [
        ...(seen.size ? [{ sessionIds: { hasSome: [...seen] } }] : []),
        ...(nextComplete ? [{ sessionOrigins: { path: [OMITTED_SESSIONS], not: Prisma.AnyNull } }] : []),
        ...(historicalCutoff ? [{ executorId: input.executorId, NOT: { sessionIds: { isEmpty: true } } }] : []),
      ],
      status: { in: [...TICKET_WORK_LIVE_STATUSES] },
    },
    select: {
      agentId: true, deliveryReceipt: true, executorId: true, id: true, lastObservedTurn: true, organizationId: true,
      policyId: true, sessionIds: true,
      sessionOrigins: true, taskId: true, triggerId: true,
    },
  })
  const retained = records.map(record => {
    const origins = ticketWorkSessionOriginsOf(record.sessionOrigins)
    const omitted = omittedSessionsOf(record.sessionOrigins)
    const historical = new Set(historicalCutoff && record.executorId === input.executorId
      ? record.sessionIds.filter(id => {
        const origin = origins[id]
        return !seen.has(id) && !omitted[id] && SESSION_UUID.test(id) && origin?.executorId === input.executorId
          && origin.actorUserId && origin.contextId && Date.parse(origin.startedAt) < +historicalCutoff
      }) : [])
    return { historical, omitted, origins, record }
  })
  const historicalIds = [...new Set(retained.flatMap(row => [...row.historical]))]
  // The pre-upgrade scan could have lost its row before heartbeat evidence was retained. The
  // signed relay's immutable owner and first sighting establish prior presence only.
  const historicalSightings = new Map(historicalCutoff && historicalIds.length
    ? (await tx.executorHostSession.findMany({
      where: { executorId: input.executorId, sessionId: { in: historicalIds },
        importGrantId: null, firstObservedAt: { lt: historicalCutoff } },
      select: { ownerKey: true, sessionId: true },
    })).map(row => [row.sessionId, row.ownerKey]) : [])
  let closedAny = false
  for (const { historical, omitted, origins, record } of retained) {
    // Each session's own owner key on this machine — its machine and policy as recorded when it
    // started (`session_origins`), else the record's: one started on another machine, or listed
    // under any other owner, is not this report's to speak for.
    const expected = new Map<string, string>()
    for (const sessionId of record.sessionIds) {
      const origin = origins[sessionId]
      const elsewhere = (origin?.executorId ?? record.executorId) !== input.executorId
      const hasSighting = historical.has(sessionId) && historicalSightings.has(sessionId)
      if (elsewhere || (!seen.has(sessionId) && !omitted[sessionId] && !hasSighting)) continue
      const owner = await ticketWorkSessionOwner(tx, origin, record)
      if (!owner) continue
      expected.set(sessionId, executorCodingSessionOwnerKey(input.executorId, owner))
    }
    if (expected.size === 0) continue
    const own = (sessions: readonly ExecutorCodingSessionSummary[]) =>
      sessions.filter((session) => expected.get(session.sessionId) === session.ownerKey)
    const ownNext = own(next)
    const ownPrevious = own(previous)
    const listedByOwner = new Set(ownNext.map(row => row.sessionId))
    const remembered = new Map<string, number | null>()
    for (const [sessionId, ownerKey] of expected) {
      const row = omitted[sessionId]
      if (row?.ownerKey === ownerKey && observedAt !== undefined && observedAt > Date.parse(row.observedAt)) {
        remembered.set(sessionId, row.turn)
      } else if (historical.has(sessionId) && historicalSightings.get(sessionId) === ownerKey) {
        remembered.set(sessionId, null)
      }
    }
    const { closed, wakes } = ticketWorkSessionWakes({
      // A foreign listing for the same ID is inconclusive, even on a complete scan.
      named: new Set([...expected.keys()].filter(id => !listed.has(id) || listedByOwner.has(id))),
      next: ownNext,
      nextComplete,
      observed: numberMap(record.lastObservedTurn),
      previous: ownPrevious,
      previouslySeenOpen: remembered,
    })
    // A retained report may still show the same request after the old dispatch,
    // pending kickoff or unstarted run was withdrawn. A fresh probe is the retry
    // signal even when the original queue job has already completed or died.
    if (freshBridge && record.triggerId) {
      for (const row of ownNext) {
        if (row.turn === undefined) continue
        const question = row.status === 'working' ? row.ticketQuestionId : undefined
        const firstReview = origins[row.sessionId]?.role === 'reviewer'
          && isFirstTicketReviewTurn(record.deliveryReceipt, row)
        if ((!question && !firstReview) || (question && wakes.some(wake => wake.sessionId === row.sessionId
          && wake.questionId === question))) continue
        const key = `session:${row.sessionId}:${row.turn}:${question ?? row.status}`
        const delivery = await tx.agentTriggerDelivery.findFirst({
          where: { triggerId: record.triggerId, dedupeKey: key }, select: { status: true, errorMessage: true },
        })
        const deferred = delivery?.status === 'skipped'
          && delivery.errorMessage === (question ? TICKET_QUESTION_AWAITING_REPORT : 'machine_offline')
        if (!deferred && (delivery || !question)) continue
        // Keep the historical job and its attempts. Only a finished job yields its key.
        await tx.queueJob.updateMany({ where: { topic: TICKET_WORK_SESSION_TOPIC, idempotencyKey: key,
          status: { in: ['dead', 'done'] } }, data: { idempotencyKey: null } })
        if (question) wakes.push({ sessionId: row.sessionId, status: 'working', questionId: question, turn: row.turn })
        else if (!wakes.some(wake => wake.sessionId === row.sessionId && wake.turn === row.turn
          && wake.status === 'waiting_for_input')) {
          wakes.push({ sessionId: row.sessionId, status: 'waiting_for_input', turn: row.turn })
        }
      }
    }
    await enqueueSessionWakes(tx, record, wakes)
    await forgetTicketWorkSessionsInTransaction(tx, { sessionIds: closed, workId: record.id })
    const removed = [...closed, ...ownNext.map(row => row.sessionId)].filter(id => omitted[id])
    const added: Record<string, OmittedSession> = {}
    if (previousBridge) {
      for (const row of ownPrevious) {
        if (row.status === 'closed' || listedByOwner.has(row.sessionId) || closed.includes(row.sessionId)) continue
        const saved = omitted[row.sessionId]
        if (saved?.ownerKey === row.ownerKey
          && Date.parse(saved.observedAt) >= Date.parse(previousBridge.observedAt)) continue
        added[row.sessionId] = { ownerKey: row.ownerKey, observedAt: previousBridge.observedAt, turn: row.turn ?? null }
      }
    }
    await saveOmittedSessions(tx, record.id, added, removed)
    closedAny ||= closed.length > 0
  }
  if (closedAny) await enqueueTicketWorkSweep(tx, input.now)
}

/**
 * The machine is here: the sweep resumes the work waiting for it, and — when it has just come
 * online — places queued work on it. Only work the sweep would act on counts (a trigger that is
 * on, active and an agent's), so a record the sweep leaves alone never makes every heartbeat
 * enqueue it. Nothing to do costs one indexed count.
 */
export const enqueueTicketWorkForMachineInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { cameOnline: boolean; executorId: string; now: Date },
): Promise<void> => {
  const waiting = await tx.agentTicketWork.count({
    where: {
      executorId: input.executorId, stateReason: 'machine_offline', status: 'waiting_machine',
      trigger: { agentId: { not: null }, enabled: true, status: 'active' },
    },
  })
  if (waiting > 0) {
    await enqueueTicketWorkSweep(tx, input.now)
    return
  }
  if (!input.cameOnline) return
  const queuedOnItsPools = await tx.executorStandingPolicyExecutor.count({
    where: { executorId: input.executorId, policy: { status: 'live', ticketWork: { some: { status: 'queued' } } } },
  })
  if (queuedOnItsPools > 0) await enqueueTicketWorkSweep(tx, input.now)
}

/** Whether the machine was offline, or unheard-from long enough to count as offline, before this call. */
export const executorWasOffline = (
  executor: { lastSeenAt: Date | null; status: string },
  now: Date,
): boolean => executor.status === 'offline' || !executor.lastSeenAt || executor.lastSeenAt < executorHeartbeatCutoff(now)

/** The whole intake, as `reportExecutorHeartbeat` calls it after storing the report. */
export const intakeTicketWorkHeartbeatInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    cameOnline: boolean
    executorId: string
    localMcp?: ExecutorLocalMcpReport
    now: Date
    previousLocalMcp: unknown
  },
): Promise<void> => {
  if (input.localMcp) {
    await intakeSessionReport(tx, {
      executorId: input.executorId, localMcp: input.localMcp, now: input.now, previousLocalMcp: input.previousLocalMcp,
    })
  }
  await enqueueTicketWorkForMachineInTransaction(tx, input)
}
