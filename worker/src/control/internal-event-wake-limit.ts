import { Prisma } from '@prisma/client'
import { INTERNAL_EVENT_COUNTED_WAKE_OUTCOMES, type InternalEventDefinition } from '@nessie/schemas'

import { findPendingInternalEventKickoff } from './internal-event-kickoff.js'
import { lockInternalEventSubject } from './internal-event-subject-thread.js'

/**
 * A subject's wake limit (docs/standards/internal-events.md → "Wake limits").
 * A stranger who writes again and again folds into one waiting kickoff while
 * a run works, but the stream never has to end, so an event may bound how
 * often one subject wakes its agent: a fire past `perHour` in the last hour or
 * `perDay` in the last 24 hours is skipped as `wake_limit`, and wakes nothing.
 *
 * Counted after the dedupe and before the recheck, so a limited subject costs
 * one indexed count — through the partial index that holds only the wakes
 * that cost a run — and no hook. A fold into a kickoff still waiting costs no
 * run and is never limited: a limited fire whose subject has one goes on, and
 * folds or, if a drain took it meanwhile, is skipped after all.
 *
 * The count is taken under the (trigger, subject) lock, held to the source's
 * commit, so two fires for one subject never both pass a limit one reaches.
 */

/** What a fire for a subject may do: wake as usual, only fold into a waiting kickoff, or nothing. */
export type SubjectWakeAllowance = 'free' | 'fold_only' | 'limited'

const COUNTED = Prisma.raw(INTERNAL_EVENT_COUNTED_WAKE_OUTCOMES.map((outcome) => `'${outcome}'`).join(', '))

/**
 * One subject's counted wakes on one trigger in the last hour and the last
 * day. `LOCALTIMESTAMP` is what `created_at`'s default stores, in the same
 * type. The outcome list is the index's own predicate, word for word, or the
 * planner cannot prove the index covers the read.
 */
export const subjectWakeCounts = async (
  tx: Prisma.TransactionClient,
  input: { triggerId: string; subjectKey: string },
): Promise<{ hour: number; day: number }> => {
  const rows = await tx.$queryRaw<Array<{ hour: number; day: number }>>(Prisma.sql`
    SELECT count(*) FILTER (WHERE "created_at" > LOCALTIMESTAMP - interval '1 hour')::int AS "hour",
           count(*)::int AS "day"
    FROM "agent_trigger_deliveries"
    WHERE "trigger_id" = ${input.triggerId}::uuid
      AND "subject_key" = ${input.subjectKey}
      AND "created_at" > LOCALTIMESTAMP - interval '24 hours'
      AND ("payload"->>'outcome') IN (${COUNTED})
  `)
  return rows[0] ?? { hour: 0, day: 0 }
}

/** When both rolling windows next have room, using the same clock and counted rows as admission. */
export const subjectWakeRetryDelay = async (tx: Prisma.TransactionClient, triggerId: string,
  subjectKey: string, limits: { perHour: number; perDay: number }) => {
  const [row] = await tx.$queryRaw<Array<{ delay: number }>>(Prisma.sql`
    WITH wakes AS (
      SELECT "created_at", row_number() OVER (ORDER BY "created_at" DESC) AS n
      FROM "agent_trigger_deliveries"
      WHERE "trigger_id" = ${triggerId}::uuid AND "subject_key" = ${subjectKey}
        AND "created_at" > LOCALTIMESTAMP - interval '24 hours'
        AND ("payload"->>'outcome') IN (${COUNTED})
    )
    SELECT ceil(extract(epoch FROM (greatest(
      max("created_at") FILTER (WHERE n = ${limits.perHour}) + interval '1 hour',
      max("created_at") FILTER (WHERE n = ${limits.perDay}) + interval '24 hours',
      LOCALTIMESTAMP
    ) - LOCALTIMESTAMP)) * 1000)::int AS delay FROM wakes
  `)
  return (row?.delay ?? 0) + 1000
}

export const subjectWakeAllowance = async (
  tx: Prisma.TransactionClient,
  input: { entry: InternalEventDefinition; launchRevision: string; triggerId: string
    agentId: string; subjectKey: string | null },
): Promise<SubjectWakeAllowance> => {
  const limits = input.entry.subjectWakeLimits
  if (!limits || input.subjectKey === null) return 'free'
  await lockInternalEventSubject(tx, input.triggerId, input.subjectKey)
  const counts = await subjectWakeCounts(tx, { triggerId: input.triggerId, subjectKey: input.subjectKey })
  if (counts.hour < limits.perHour && counts.day < limits.perDay) return 'free'
  const waiting = await findPendingInternalEventKickoff(tx, {
    agentId: input.agentId, launchRevision: input.launchRevision,
    triggerId: input.triggerId,
    subjectKey: input.subjectKey,
    purpose: input.entry.purpose,
  })
  return waiting ? 'fold_only' : 'limited'
}
