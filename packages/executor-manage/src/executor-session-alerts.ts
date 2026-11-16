import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { queueUserAlertDelivery } from '@nessie/runtime'
import {
  EXECUTOR_CODING_SESSION_OPEN_STATUSES, EXECUTOR_SESSION_ALERT_TOPIC, EXISTING_CODING_SESSION_OWNER_KEY,
  ExecutorSessionAlertJobPayloadSchema, ExecutorSessionAlertMetadataSchema,
  type ExecutorSessionAlertReason,
} from '@nessie/schemas'

import { sessionGrantWhere } from './executor-session-access.js'
import { executorCandidateTeamIds, type ExecutorSessionTransition } from './executor-session-changes.js'

type Tx = Prisma.TransactionClient

const PERSON_CLOSE_WINDOW_MS = 86_400_000

/**
 * Which alert, if any, one transition is (docs/executor-protocol/live-sessions.md
 * → "Alerts"):
 *
 * - `waiting`: the session began waiting on its owner for something they can
 *   answer, having waited on nothing answerable before. One wait rings once:
 *   a second request joining it rings nothing, and neither does answering the
 *   first of several, though that moves `since` to the next one's. The
 *   summary names no request, so a wait that ended and began again between
 *   two reports reads as one; the daemon reports each request opening and
 *   settling at once, so that takes two events inside one exchange;
 * - `failed`, `closed`: a session that was running stopped that way;
 * - `turn_finished`: a session that was running is back waiting for input with
 *   nothing pending, or a turn began and ended between two reports.
 *
 * A session found already open on the computer belongs to its own client, so
 * its owner is sitting at it: it never alerts. A session first seen in this
 * report has no "was running" to compare and alerts only for a wait.
 */
export const executorSessionAlertReason = (
  transition: ExecutorSessionTransition,
): ExecutorSessionAlertReason | null => {
  const { before, pending } = transition
  if (transition.ownerKey === EXISTING_CODING_SESSION_OWNER_KEY) return null
  if (pending?.answerable && transition.status !== 'closed' && transition.status !== 'failed'
    && !before?.pending?.answerable) return 'waiting'
  if (!before || !EXECUTOR_CODING_SESSION_OPEN_STATUSES.has(before.status)) return null
  if (transition.status === 'failed') return 'failed'
  if (transition.status === 'closed') return 'closed'
  if (transition.status !== 'waiting_for_input' || pending) return null
  const turnEnded = transition.lastTurnEndedAt !== null && (before.lastTurnEndedAt === null
    || transition.lastTurnEndedAt.getTime() > before.lastTurnEndedAt.getTime())
  return before.status !== 'waiting_for_input' || turnEnded ? 'turn_finished' : null
}

const transitionInstant = (transition: ExecutorSessionTransition, reason: ExecutorSessionAlertReason): number =>
  reason === 'waiting' && transition.pending ? Date.parse(transition.pending.since)
    : reason === 'turn_finished' && transition.lastTurnEndedAt ? transition.lastTurnEndedAt.getTime()
      : Date.parse(transition.updatedAt)

export const executorSessionAlertEventKey = (
  transition: ExecutorSessionTransition, reason: ExecutorSessionAlertReason,
): string => `executor-session:${transition.executorId}:${transition.sessionId}:${reason}:${
  transitionInstant(transition, reason)}`

/**
 * One bell row for the session's owner per transition, and one push job for
 * it, in the intake transaction. `(user_id, event_key)` is unique, so a
 * report retried after a lost response writes nothing twice. The owner is
 * addressed only while their product grant stands; the alert reader and push
 * delivery independently admit the recipient's current human authority. Nobody
 * it is shared with is alerted, since only the owner can answer or act on it.
 */
export const writeExecutorSessionAlerts = async (
  tx: Tx, executorId: string, transitions: readonly ExecutorSessionTransition[], now: Date,
): Promise<number> => {
  const due = transitions.flatMap((transition) => {
    const reason = executorSessionAlertReason(transition)
    return reason ? [{ transition, reason }] : []
  })
  if (due.length === 0) return 0
  const executor = await tx.executor.findUnique({
    where: { id: executorId },
    select: { organizationId: true, pairingOwnerUserId: true, pairingTeamId: true, projectId: true,
      project: { select: { teamId: true } }, teamAccess: { select: { teamId: true } } },
  })
  if (!executor) return 0
  const ownerUserId = executor.pairingOwnerUserId
  let written = 0
  for (const { transition, reason } of due) {
    const { sessionId } = transition
    // A Close the owner pressed is not news to them.
    if (reason === 'closed' && await tx.executorCodingSessionCloseRequest.count({ where: {
      executorId, sessionId, reason: 'person', createdAt: { gt: new Date(now.getTime() - PERSON_CLOSE_WINDOW_MS) },
    } })) continue
    let teamId: string | null = null
    for (const candidate of await executorCandidateTeamIds(tx, executor)) {
      const where = await sessionGrantWhere(tx, {
        userId: ownerUserId, organizationId: executor.organizationId, teamId: candidate,
      })
      if (await tx.executorHostSession.count({ where: { AND: [where, { executorId, sessionId }] } })) {
        teamId = candidate
        break
      }
    }
    if (!teamId) continue
    const eventKey = executorSessionAlertEventKey(transition, reason)
    if (reason === 'waiting') {
      // One wait at a time: an earlier wait's row is settled when a new one rings.
      await tx.userAlert.updateMany({
        where: { userId: ownerUserId, kind: 'executor_session', executorId, executorSessionId: sessionId,
          readAt: null, eventKey: { not: eventKey }, metadata: { path: ['reason'], equals: 'waiting' } },
        data: { readAt: now },
      })
    }
    const created = await tx.userAlert.createManyAndReturn({
      data: [{
        organizationId: executor.organizationId, userId: ownerUserId, kind: 'executor_session',
        executorId, executorSessionId: sessionId, eventKey,
        metadata: ExecutorSessionAlertMetadataSchema.parse({
          reason, pendingKind: reason === 'waiting' ? transition.pending?.kind ?? null : null, teamId,
        }),
      }],
      skipDuplicates: true,
      select: { id: true },
    })
    if (created.length === 0) continue
    written += 1
    // Live in the bell; the push is this kind's own topic, queued below.
    await queueUserAlertDelivery(tx, created)
    await enqueueQueueJob(tx, {
      topic: EXECUTOR_SESSION_ALERT_TOPIC,
      payload: ExecutorSessionAlertJobPayloadSchema.parse({
        organizationId: executor.organizationId, userId: ownerUserId, executorId, sessionId, reason, eventKey,
      }),
      idempotencyKey: eventKey,
    })
  }
  return written
}
