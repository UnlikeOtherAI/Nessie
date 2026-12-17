import { Prisma, type AgentTriggerType } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { isUntrustedInput } from '@nessie/schemas'

import { isOneOffSchedule } from './trigger-done.js'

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

/** The fields `isStandingTrigger` reads. */
export type StandingTriggerCandidate = {
  agentId: string | null
  config: unknown
  crmWatchId: string | null
  guestBookingAllocationId: string | null
  managedSourceKey: string | null
  personalSmsAccessId: string | null
  retiredAt: Date | null
  type: AgentTriggerType
  workflowInstallationId: string | null
}

/**
 * The trigger types that report more than once without being asked again. A
 * `scheduled` trigger only when it recurs. `manual` runs when pressed; ticket
 * and document triggers work in a thread per ticket or page.
 */
const STANDING_TYPES: ReadonlySet<AgentTriggerType> = new Set(['scheduled', 'interval', 'event', 'webhook'])

/**
 * The explicit list of standing triggers: the ones that get a conversation of
 * their own in an agent DM. An agent's recurring schedule, interval, event or
 * webhook, not retired. Never a one-off, a `skipWhenEmpty` schedule (its target
 * thread is its input), an untrusted-input route, a platform-managed row
 * (check-backs, research wakes, channel policy, mail replies, repositories:
 * `managed_source_key`, or a retired channel-policy row), a CRM watch, a
 * booking or personal SMS route, or a workflow's trigger. Says nothing about
 * whether it is enabled: that is a question for the caller.
 */
export const isStandingTrigger = (trigger: StandingTriggerCandidate): boolean =>
  trigger.agentId !== null
  && trigger.retiredAt === null
  && trigger.managedSourceKey === null
  && trigger.crmWatchId === null
  && trigger.guestBookingAllocationId === null
  && trigger.personalSmsAccessId === null
  && trigger.workflowInstallationId === null
  && STANDING_TYPES.has(trigger.type)
  && !(trigger.type === 'scheduled' && isOneOffSchedule(trigger))
  && !triggerSkipsWhenEmpty(trigger.config)
  && !isUntrustedInput(trigger.config)

/**
 * `config.skipWhenEmpty === true`, the same reading the scheduler and the
 * database's report-thread trigger make. Such a schedule never has a report
 * thread.
 */
export const triggerSkipsWhenEmpty = (config: unknown): boolean =>
  isJsonRecord(config) && config['skipWhenEmpty'] === true
