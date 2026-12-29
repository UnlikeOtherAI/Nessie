import { delegatedTicketName, delegatedTicketAccessibleName } from '../../shared/delegated-ticket-presentation'
import {
  TICKET_WORK_LIVE_STATUSES,
  TicketTriggerBindingRefusalPayloadSchema,
  TicketTriggerDeliveryPayloadSchema,
  type TicketTriggerSkipReason,
  type TicketWorkChipRecord,
  type TicketWorkHistoryEntry,
  type TicketWorkSkipNotice,
  type TicketWorkStateReason,
  type TicketWorkStatus,
  type TicketWorkWakeReason,
} from '@nessie/schemas'
import i18n from '../../../i18n/i18n'
import { triggerText } from '../../../lib/trigger-text'

/**
 * How ticket work reads to the people on a project
 * (docs/standards/ticket-work.md → "What the project sees"): the chip in the
 * ticket dialog, the dot on a board card and a trigger's delivery rows all say
 * the same state in the same words. None of it names a machine.
 */

const LIVE = new Set<string>(TICKET_WORK_LIVE_STATUSES)
const ui = (key: string, values: Record<string, string | number> = {}): string =>
  triggerText(`ticket.workUi.${key}`, values)

export const isLiveTicketWork = (status: TicketWorkStatus): boolean => LIVE.has(status)

export const ticketWorkStatusLabel = (status: TicketWorkStatus): string => ui(`status.${status}`)

export const ticketWorkStateReasonLabel = (reason: TicketWorkStateReason): string =>
  ui(`reason.${reason}`)

/** The dot's colour, from the same tokens the rest of the admin's state dots use. */
export const TICKET_WORK_STATUS_DOT: Record<TicketWorkStatus, string> = {
  queued: 'var(--warning-text)',
  active: 'var(--success-text)',
  parked: 'var(--info-text)',
  waiting_machine: 'var(--warning-text)',
  done: 'var(--tx3)',
  cancelled: 'var(--tx3)',
  failed: 'var(--danger-text)',
}

/** "Woken: …" — what a wake was for, as the chip and the delivery rows say it. */
export const ticketWakeReasonLabel = (reason: TicketWorkWakeReason): string =>
  triggerText(`ticket.delivery.wakeReasons.${reason}`)

const locale = (): string => i18n.resolvedLanguage ?? i18n.language ?? 'en-GB'
export const ticketWorkClock = (value: string): string =>
  new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(value))

const day = (value: string): string => {
  const date = new Date(value)
  const today = new Date()
  return date.toDateString() === today.toDateString()
    ? ticketWorkClock(value)
    : `${new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' }).format(date)} ${ticketWorkClock(value)}`
}

/** "CTO · working · started 14:05" */
export const ticketWorkHeadline = (record: TicketWorkChipRecord): string => {
  const started = { agent: record.agent.name, time: day(record.startedAt) }
  // The ticket stays active even when the goal directly below is paused.
  if (record.goalEnabled && record.status === 'active') return ui('goalHeadline', started)
  return ui('headline', { ...started, status: ticketWorkStatusLabel(record.status) })
}

/**
 * A refused move back that left this record parked, if the ticket's newest
 * skip is one: the ticket then sits in a start-work column while its work
 * waits, and "moving it back resumes it" would be false for everyone reading.
 */
export const refusedReentryOf = (
  record: TicketWorkChipRecord,
  lastSkip: TicketWorkSkipNotice | null,
): TicketWorkSkipNotice | null =>
  record.status === 'parked' && lastSkip?.reentry && lastSkip.triggerId === record.triggerId ? lastSkip : null

/** How a stopped record starts again: the same move for every per-ticket limit. */
const limitRemedy = (): string => ui('limitRemedy')

/** Live work that waits for a machine, in the chip's words (T4). */
const machineWaitLine = (record: TicketWorkChipRecord): string | null => {
  if (record.status === 'queued') {
    const why = record.stateReason === 'queued_no_free_machine'
      || record.stateReason === 'queued_machines_offline'
      ? ticketWorkStateReasonLabel(record.stateReason)
      : null
    if (record.queuePosition) {
      return why
        ? ui('queuePositionReason', { position: record.queuePosition, reason: why })
        : ui('queuePosition', { position: record.queuePosition })
    }
    return why ? ui('queueReason', { reason: why }) : ui('queuedForMachine')
  }
  if (record.status !== 'waiting_machine') return null
  switch (record.stateReason) {
    case 'machine_offline':
      return ui('machineOffline', {
        since: record.machineOfflineSince ? ui('since', { time: day(record.machineOfflineSince) }) : '',
      })
    case 'machine_access_not_set_up': return ui('machineAccessNotSetUp')
    case 'machine_access_suspended': return ui('machineAccessSuspended')
    default: return null
  }
}

/** The line under the headline: why it stopped, or why it waits. */
export const ticketWorkStateLine = (
  record: TicketWorkChipRecord,
  lastSkip: TicketWorkSkipNotice | null = null,
): string | null => {
  if (record.stateReason === 'limit_wakes') {
    return ui('stoppedWakes', { count: record.wakeCount, remedy: limitRemedy() })
  }
  if (record.stateReason === 'limit_hours') return ui('stoppedHours', { remedy: limitRemedy() })
  if (record.stateReason === 'limit_cost') return ui('stoppedCost', { remedy: limitRemedy() })
  if (record.stateReason === 'limit_daily') return ui('stoppedDaily')
  if (record.stateReason === 'machine_access_ended' && !isLiveTicketWork(record.status)) {
    return ui('machineAccessEnded')
  }
  const refused = refusedReentryOf(record, lastSkip)
  if (refused) return ticketSkipSentence(refused.reason, { reentry: true })
  if (record.status === 'parked') return ui('parkedInReview')
  const waiting = machineWaitLine(record)
  if (waiting) return waiting
  if (!record.stateReason) return null
  return ui('stateReasonLine', {
    reason: ticketWorkStateReasonLabel(record.stateReason).replace(/^./u, (first) => first.toLocaleUpperCase(locale())),
    time: record.endedAt ? ui('endedAt', { time: day(record.endedAt) }) : '',
  })
}

/** "Ran without a machine: …" — use the stable refusal reason, never server English. */
export const ticketWorkMachineRefusalLine = (record: TicketWorkChipRecord): string | null =>
  record.machineRefusal && isLiveTicketWork(record.status)
    ? triggerText(`ticket.delivery.machineRefusal.${record.machineRefusal.reason}`)
    : null

/** What live work that waits for a machine waits on, for a history row. */
const machineWaitPhrase = (reason: TicketWorkStateReason | null): string =>
  reason === 'machine_offline' ? ui('machineReconnect') : ui('machineAccess')

/** What one `work_*` row says happened, and why, from its event, status and reason. */
const historyPhrase = (entry: TicketWorkHistoryEntry): string => {
  const why = entry.reason ? ticketWorkStateReasonLabel(entry.reason) : null
  switch (entry.eventType) {
    case 'work_started':
      if (entry.status === 'queued') return ui('history.startedQueued')
      return entry.status === 'waiting_machine'
        ? ui('history.startedWaiting', { what: machineWaitPhrase(entry.reason) })
        : ui('history.started')
    case 'work_queued':
      if (entry.previousReason === 'machine_offline') {
        return ui('history.queuedAfterOffline', { reason: why ? ui('history.because', { reason: why }) : '' })
      }
      return why ? ui('history.queuedReason', { reason: why }) : ui('history.queued')
    case 'work_paused':
      return why ? ui('history.pausedReason', { reason: why }) : ui('history.parked')
    case 'work_resumed':
      if (entry.previousReason === 'machine_offline') return ui('history.resumedOnline')
      if (entry.status === 'queued') return ui('history.resumedQueued')
      return entry.status === 'waiting_machine'
        ? ui('history.resumedWaiting', { what: machineWaitPhrase(entry.reason) })
        : ui('history.resumed')
    case 'work_ended':
      return why ? ui('history.endedReason', { reason: why }) : ui('history.ended')
  }
}

/** One row of the chip's history. */
export const ticketWorkHistoryLine = (entry: TicketWorkHistoryEntry, accessible = false): string => ui('history.line', {
  time: day(entry.at),
  what: `${entry.delegatedOwner
    ? (accessible ? delegatedTicketAccessibleName : delegatedTicketName)(entry.delegatedOwner)
    : entry.agentName} ${historyPhrase(entry)}`,
  by: entry.byName ? ui('history.by', {
    name: entry.byDelegatedOwner
      ? (accessible ? delegatedTicketAccessibleName : delegatedTicketName)(entry.byDelegatedOwner) : entry.byName,
  }) : '',
})

/** "Last woken 14:32 by a comment · wake 3 of 30" */
export const ticketWorkWakeLine = (record: TicketWorkChipRecord): string | null => {
  if (!record.lastWakeAt || !record.lastWakeReason) return null
  const line = ui('lastWoken', { time: day(record.lastWakeAt), reason: ticketWakeReasonLabel(record.lastWakeReason) })
  const count = record.wakeLimit ? ui('wakeCount', { count: record.wakeCount, limit: record.wakeLimit }) : ''
  return count ? `${line} ${count}` : line
}

const REENTRY_SKIP_REASONS = new Set<TicketTriggerSkipReason>([
  'agent_origin', 'token_origin', 'source_origin', 'system_origin', 'not_board_editor',
])

/** Translate the UI projection from the stable reason; schema prose stays protocol data. */
export const ticketSkipSentence = (
  reason: TicketTriggerSkipReason,
  options: { reentry?: boolean } = {},
): string => triggerText(
  options.reentry && REENTRY_SKIP_REASONS.has(reason)
    ? `ticket.delivery.reentry.${reason}`
    : `ticket.delivery.skipped.${reason}`,
)

/** A ticket delivery on a trigger's page. Null for any other trigger payload. */
export const ticketDeliveryLine = (payload: unknown): string | null => {
  const refusal = TicketTriggerBindingRefusalPayloadSchema.safeParse(payload)
  if (refusal.success) return triggerText(`ticket.delivery.machineRefusal.${refusal.data.reason}`)
  const parsed = TicketTriggerDeliveryPayloadSchema.safeParse(payload)
  if (!parsed.success) return null
  const delivery = parsed.data
  if (delivery.outcome === 'skipped' && delivery.session && delivery.skipReason === 'no_longer_applies') {
    return triggerText(`ticket.delivery.sessionSkip.${delivery.session.status}`)
  }
  if (delivery.outcome === 'skipped' && delivery.skipReason) {
    const reentryReasons = new Set(['agent_origin', 'token_origin', 'source_origin', 'system_origin', 'not_board_editor'])
    return triggerText(
      delivery.reentry && reentryReasons.has(delivery.skipReason)
        ? `ticket.delivery.reentry.${delivery.skipReason}`
        : `ticket.delivery.skipped.${delivery.skipReason}`,
    )
  }
  switch (delivery.outcome) {
    case 'pickup': return triggerText('ticket.delivery.pickup')
    case 'reentry': return triggerText('ticket.delivery.reentryWake')
    case 'end': return triggerText('ticket.delivery.end')
    default:
      return triggerText('ticket.delivery.follow', {
        reason: delivery.wakeReason
          ? triggerText(`ticket.delivery.wakeReasons.${delivery.wakeReason}`)
          : triggerText('ticket.delivery.aChange'),
        untrusted: delivery.untrusted ? triggerText('ticket.delivery.untrusted') : '',
      })
  }
}

/** "Checking back at 14:35 — waiting for CI": the agent's pending reminder. */
export const ticketWorkReminderLine = (record: TicketWorkChipRecord): string | null =>
  record.pendingReminder
    ? ui('checkingBack', { time: day(record.pendingReminder.dueAt), note: record.pendingReminder.note })
    : null

/** A question pauses quiet wakes until a person answers. */
export const ticketWorkQuestionLine = (record: TicketWorkChipRecord): string | null =>
  record.awaitingAnswerAt ? ui('waitingAnswer', { time: day(record.awaitingAnswerAt) }) : null
export const inactiveTicketRuleLabel = (rule: {
  removed?: boolean | undefined
  status?: 'error' | 'needs_reauthorization' | undefined
}) => {
  if (rule.removed) return 'detail.ticketTriggerRemoved'
  if (rule.status === 'error') return 'status.error'
  if (rule.status === 'needs_reauthorization') return 'status.needsReauthorization'
  return 'status.paused'
}
