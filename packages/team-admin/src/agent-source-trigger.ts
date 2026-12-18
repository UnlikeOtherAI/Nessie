import { Prisma, type AgentTriggerStatus, type AgentTriggerType } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { internalEventByName, internalEvents, isUntrustedInput } from '@nessie/schemas'

import { isDoneOneOffSchedule, isOneOffSchedule, liveTriggerWhere } from './trigger-done.js'

/**
 * Which triggers belong to a conversation in an agent DM
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D1, D3), stated
 * once for a row in hand and once for the database so the list, the move and
 * the "something reports here" question all read the same rows.
 * `test/agent-trigger-route-db.test.ts` holds each pair to one answer.
 *
 * - A conversation source: what the person sees in "what reports here" and
 *   may move — standing triggers, plus a pending one-off, a watch for one
 *   arrival, a manual trigger and a `skipWhenEmpty` schedule (listed, never
 *   moved).
 * - A standing trigger: a source that keeps reporting without being asked
 *   again, and so gets a conversation of its own.
 *
 * Never either: a retired row, an arrival watch that has ended, a platform-managed one (check-backs, research
 * wakes, channel policy, mail replies, repositories), an agent's own mailbox
 * (`admitted_mailbox_id`), a CRM watch, a booking or personal SMS route, a
 * workflow's trigger, an untrusted-input route, a ticket or document trigger,
 * or an internal event that works in a thread per subject.
 */

/** The fields both predicates read. */
export type SourceTriggerCandidate = {
  admittedMailboxId: string | null
  agentId: string | null
  config: unknown
  crmWatchId: string | null
  eventName: string | null
  guestBookingAllocationId: string | null
  managedSourceKey: string | null
  nextRunAt: Date | null
  personalSmsAccessId: string | null
  retiredAt: Date | null
  status: AgentTriggerStatus
  type: AgentTriggerType
  workflowInstallationId: string | null
}

/** A Prisma `select` that loads a `SourceTriggerCandidate`. */
export const sourceTriggerCandidateSelect = {
  admittedMailboxId: true, agentId: true, config: true, crmWatchId: true, eventName: true,
  guestBookingAllocationId: true, managedSourceKey: true, nextRunAt: true, personalSmsAccessId: true,
  retiredAt: true, status: true, type: true, workflowInstallationId: true,
} as const satisfies Prisma.AgentTriggerSelect

/**
 * An arrival watch's `config.watch` (docs/standards/arrival-watches.md), read
 * as loosely as the database reads it below. One that has ended is never a
 * source. A watch for one arrival is like a one-off: it answers where it was
 * asked. Only a repeating one is standing.
 */
const arrivalWatchOf = (config: unknown): { ended: boolean; standing: boolean } => {
  const watch = isJsonRecord(config) ? config['watch'] ?? null : null
  if (watch === null) return { ended: false, standing: true }
  return isJsonRecord(watch)
    ? { ended: (watch['endedAt'] ?? null) !== null, standing: watch['repeat'] === true }
    : { ended: false, standing: false }
}

const SOURCE_TYPES: readonly AgentTriggerType[] = ['manual', 'scheduled', 'interval', 'event', 'webhook']
/** `manual` runs when pressed; a one-off scheduled is left out below. */
const STANDING_TYPES: readonly AgentTriggerType[] = ['scheduled', 'interval', 'event', 'webhook']

/**
 * `config.skipWhenEmpty === true`, the same reading the scheduler and the
 * database's report-thread trigger make. Such a schedule's target thread is
 * its input, so it never has a report thread.
 */
export const triggerSkipsWhenEmpty = (config: unknown): boolean =>
  isJsonRecord(config) && config['skipWhenEmpty'] === true

/** An internal event that opens its own thread per subject; an unknown event counts as one. */
const worksPerSubject = (eventName: string | null): boolean =>
  eventName !== null && internalEventByName(eventName)?.threads !== 'fixed'

const fixedEventNames = (): string[] =>
  internalEvents().filter((entry) => entry.threads === 'fixed').map((entry) => entry.name)

/** A trigger a person sees and may move in an agent DM's conversations. */
export const isConversationSourceTrigger = (trigger: SourceTriggerCandidate): boolean =>
  trigger.agentId !== null
  && trigger.retiredAt === null
  && trigger.managedSourceKey === null
  && trigger.admittedMailboxId === null
  && trigger.crmWatchId === null
  && trigger.guestBookingAllocationId === null
  && trigger.personalSmsAccessId === null
  && trigger.workflowInstallationId === null
  && SOURCE_TYPES.includes(trigger.type)
  && !isDoneOneOffSchedule(trigger)
  && !arrivalWatchOf(trigger.config).ended
  && !worksPerSubject(trigger.eventName)
  && !isUntrustedInput(trigger.config)

/**
 * `isConversationSourceTrigger` for the database. A function, because the
 * internal-event catalogue it reads can gain entries. `untrustedInput` counts
 * when the key is present, JSON null included, as `isUntrustedInput` reads it:
 * a path read that finds no key is SQL NULL (`DbNull`); a JSON null is not.
 */
export const conversationSourceTriggerWhere = (): Prisma.AgentTriggerWhereInput => ({
  agentId: { not: null },
  retiredAt: null,
  managedSourceKey: null,
  admittedMailboxId: null,
  crmWatchId: null,
  guestBookingAllocationId: null,
  personalSmsAccessId: null,
  workflowInstallationId: null,
  type: { in: [...SOURCE_TYPES] },
  AND: [
    liveTriggerWhere,
    { OR: [{ eventName: null }, { eventName: { in: fixedEventNames() } }] },
    { config: { path: ['untrustedInput'], equals: Prisma.DbNull } },
    { config: { path: ['watch', 'endedAt'], equals: Prisma.AnyNull } },
  ],
})

/**
 * The explicit list of standing triggers: a source that is a recurring
 * schedule, an interval, an event or a webhook, and not `skipWhenEmpty` or a
 * watch for one arrival. Says nothing about whether it is enabled: that is a
 * question for the caller.
 */
export const isStandingTrigger = (trigger: SourceTriggerCandidate): boolean =>
  isConversationSourceTrigger(trigger)
  && STANDING_TYPES.includes(trigger.type)
  && !isOneOffSchedule(trigger)
  && arrivalWatchOf(trigger.config).standing
  && !triggerSkipsWhenEmpty(trigger.config)

/** `isStandingTrigger` for the database; each arm is true or false for every row. */
export const standingTriggerWhere = (): Prisma.AgentTriggerWhereInput => ({
  AND: [
    conversationSourceTriggerWhere(),
    { type: { in: [...STANDING_TYPES] } },
    { OR: [
      { type: { not: 'scheduled' } },
      { AND: [
        { config: { path: ['cron'], not: Prisma.AnyNull } },
        { OR: [{ config: { path: ['mode'], equals: Prisma.AnyNull } }, { config: { path: ['mode'], not: 'once' } }] },
      ] },
    ] },
    { OR: [
      { config: { path: ['skipWhenEmpty'], equals: Prisma.AnyNull } },
      { config: { path: ['skipWhenEmpty'], not: true } },
    ] },
    { OR: [
      { config: { path: ['watch'], equals: Prisma.AnyNull } },
      { AND: [{ config: { path: ['watch', 'repeat'], not: Prisma.AnyNull } },
        { config: { path: ['watch', 'repeat'], equals: true } }] },
    ] },
  ],
})
