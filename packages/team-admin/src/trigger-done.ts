import { Prisma } from '@prisma/client'
import { isJsonRecord, isOneOffConfig } from '@nessie/runtime'
import type { AgentTriggerRecord } from '@nessie/schemas'

/**
 * A one-off schedule that is done, in one place.
 *
 * A one-off is a `scheduled` trigger with a single occurrence. Two doors write
 * one: the agent's own `schedule_task` (`config.mode: 'once'`) and the trigger
 * editor, which stores no cron at all. The scheduler spends the occurrence by
 * clearing `next_run_at` and can never claim the row again, but nothing
 * recorded that it had finished: the first shape stayed `active` and the
 * second became `paused`, so every surface called a schedule that had already
 * run Active (or Paused) and offered Pause, Resume and Run now on it.
 *
 * So "done" is derived, not stored. There is nothing to migrate or backfill,
 * rows that finished before this existed read correctly at once, and giving a
 * done one-off a new time makes it live again with no second write to keep in
 * step. A schedule stopped by a failure is not done: `error` and
 * `needs_reauthorization` keep their own word and their remedy.
 *
 * The rule is stated twice below, once for a row in hand and once for the
 * database, because a list has to page done rows on the server. They sit
 * together so they change together, and `test/trigger-done-db.test.ts` holds them to
 * the same answer for every shape a row takes.
 */

type DoneCandidate = {
  config: unknown
  nextRunAt: Date | string | null | undefined
  status: AgentTriggerRecord['status']
  type: AgentTriggerRecord['type']
}

/**
 * One occurrence, not a recurrence. "No cron" is read at the JSON level (the
 * key absent or null) so the database can answer the same question.
 */
export const isOneOffSchedule = (trigger: Pick<DoneCandidate, 'config' | 'type'>): boolean =>
  trigger.type === 'scheduled'
  && (isOneOffConfig(trigger.config) || !isJsonRecord(trigger.config) || trigger.config['cron'] == null)

export const isDoneOneOffSchedule = (trigger: DoneCandidate): boolean =>
  isOneOffSchedule(trigger)
  && (trigger.nextRunAt === null || trigger.nextRunAt === undefined)
  && (trigger.status === 'active' || trigger.status === 'paused')

const MODE_ONCE: Prisma.AgentTriggerWhereInput = { config: { path: ['mode'], equals: 'once' } }
const NO_CRON: Prisma.AgentTriggerWhereInput = { config: { path: ['cron'], equals: Prisma.AnyNull } }

/** `isDoneOneOffSchedule`, as the database answers it. */
export const doneOneOffScheduleWhere: Prisma.AgentTriggerWhereInput = {
  type: 'scheduled',
  nextRunAt: null,
  status: { in: ['active', 'paused'] },
  OR: [MODE_ONCE, NO_CRON],
}

/**
 * Every trigger that is not a done one-off.
 *
 * Written as the cases that keep a trigger live rather than as `NOT` over the
 * rule above: a JSON path comparison answers NULL for a key that is not there,
 * `NOT NULL` is still NULL, and a row the database cannot decide would drop
 * out of both lists. Each arm here is true or false for every row.
 */
export const liveTriggerWhere: Prisma.AgentTriggerWhereInput = {
  OR: [
    { type: { not: 'scheduled' } },
    { nextRunAt: { not: null } },
    { status: { in: ['error', 'needs_reauthorization'] } },
    // A recurrence that has ended: it has a cron and is not marked once.
    {
      AND: [
        { config: { path: ['cron'], not: Prisma.AnyNull } },
        { OR: [
          { config: { path: ['mode'], equals: Prisma.AnyNull } },
          { config: { path: ['mode'], not: 'once' } },
        ] },
      ],
    },
  ],
}
