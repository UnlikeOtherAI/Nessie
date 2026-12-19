import { Prisma } from '@prisma/client'

/**
 * Where a trigger's work happens, and which thread one occurrence of it runs in
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1).
 *
 * `target_thread_id` stays where the trigger was set up: approvals, digests and
 * the launch revision name it. `report_thread_id` is the conversation in the
 * same agent DM where its runs happen, null meaning the target.
 * `agent_trigger_deliveries.run_thread_id` is the thread one occurrence was
 * given when it was first queued, and never changes.
 */

/**
 * Where a trigger reports now: its report thread, else its target. What
 * everything that starts work or filters by conversation uses, and what the
 * trigger record returns as `targetThreadId`.
 */
export const triggerReportThreadId = (trigger: {
  reportThreadId: string | null
  targetThreadId: string | null
}): string | null => trigger.reportThreadId ?? trigger.targetThreadId

/**
 * Is this run where its occurrence was given? The run's thread equals its
 * delivery's `run_thread_id`, or the trigger's target when none was recorded
 * (rows from before the column, and a run with no delivery). As tight as the
 * old comparison with the target, and unchanged by a later move. A run with
 * nowhere to compare is not admitted.
 */
export const isOccurrenceThread = (input: {
  trigger: { targetThreadId: string | null }
  delivery: { runThreadId: string | null } | null
  run: { threadId: string }
}): boolean => {
  const expected = input.delivery?.runThreadId ?? input.trigger.targetThreadId
  return expected !== null && input.run.threadId === expected
}

/**
 * `isOccurrenceThread` in SQL, over column expressions the caller names. With
 * no delivery joined, pass `NULL::uuid` as `deliveryRunThreadId`. Always true
 * or false, never NULL, so it composes under `NOT` and `OR`.
 */
export const occurrenceThreadSql = (input: {
  runThreadId: Prisma.Sql
  deliveryRunThreadId: Prisma.Sql
  triggerTargetThreadId: Prisma.Sql
}): Prisma.Sql => Prisma.sql`((${input.runThreadId}) = COALESCE(${input.deliveryRunThreadId}, ${input.triggerTargetThreadId})) IS TRUE`

/** `triggerReportThreadId(trigger) = threadId` for the database: what "filter by conversation" reads. */
export const triggerReportsIntoThreadWhere = (threadId: string): Prisma.AgentTriggerWhereInput => ({
  OR: [{ reportThreadId: threadId }, { reportThreadId: null, targetThreadId: threadId }],
})
