import type {
  AgentRecord,
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
  ChannelRecord,
  WorkflowInstallationRecord,
  WorkflowTemplateRecord,
} from '../../../lib/api-client'
import type { IconName } from '../../primitives/icons'
import type { PillTone } from '../../primitives/Pill'
import { isInternalEventTriggerConfig, readArrivalWatch, TicketChangedStoredConfigSchema } from '@nessie/schemas'
import { describeRepeatingSchedule } from '../../../lib/schedule-words'
import { deliveryStatusSentence, triggerStateSentence } from '../../../lib/status-sentences'
import { getDocumentTriggerSummary } from './document-trigger-presentation'
import { internalEventLabel, internalEventOfTrigger } from './internal-event-presentation'
import { isEmailReceivedTrigger } from './email-trigger-form'
import type { ScheduleMode } from './trigger-config'
import { triggerText } from '../../../lib/trigger-text'
import i18n from '../../../i18n/i18n'

/**
 * Single source for trigger display logic: labels, tones, icons, schedule
 * summaries and target formatting. Used by the Schedules and triggers page, the trigger
 * editor and the per-agent trigger panel.
 */

export type TriggerRegistryMaps = {
  agentsById: Map<string, AgentRecord>
  channelsById: Map<string, ChannelRecord>
  workflowInstallationsById: Map<string, WorkflowInstallationRecord>
  workflowTemplatesById: Map<string, WorkflowTemplateRecord>
}

export const formatTimestamp = (value?: string) =>
  value ? new Date(value).toLocaleString(i18n.resolvedLanguage || 'en-GB') : '—'

/**
 * A delivery payload is the audit record for an external webhook or internal
 * event fire. It is JSON from the API, but keeping the formatter defensive
 * means an unexpected future contract value is still inspectable rather than
 * disappearing from the owner's only delivery trail.
 */
export const formatTriggerDeliveryPayload = (payload: unknown): string => {
  try {
    return JSON.stringify(payload, null, 2) ?? 'undefined'
  } catch {
    return String(payload)
  }
}

export const formatRelativeTime = (value?: string): string | undefined => {
  if (!value) return undefined

  const target = new Date(value).getTime()
  if (Number.isNaN(target)) return undefined

  const deltaMs = target - Date.now()
  const absMinutes = Math.round(Math.abs(deltaMs) / 60_000)
  if (absMinutes < 1) return triggerText(deltaMs >= 0 ? 'relative.soon' : 'relative.now')
  if (absMinutes < 60) return triggerText(
    deltaMs >= 0 ? 'relative.inMinutes' : 'relative.minutesAgo',
    { count: absMinutes },
  )

  const absHours = Math.round(absMinutes / 60)
  if (absHours < 48) return triggerText(
    deltaMs >= 0 ? 'relative.inHours' : 'relative.hoursAgo',
    { count: absHours },
  )

  const absDays = Math.round(absHours / 24)
  return triggerText(deltaMs >= 0 ? 'relative.inDays' : 'relative.daysAgo', { count: absDays })
}

type TriggerState = Pick<AgentTriggerRecord, 'done' | 'status' | 'scheduledFailures' | 'watchState'>

/** The status pill's tone, from the same reading that words it (lib/status-sentences.ts). */
export const getTriggerTone = (trigger: TriggerState): PillTone =>
  triggerStateSentence(trigger).tone

/**
 * One status→{tone, dot-colour} mapping, built once from `Pill`'s own tone
 * system — the compact list dot is that same tone rendered small, in a row
 * dense enough that a full `Pill` would not fit, rather than a second
 * `Record<Status, string>` that can silently disagree with the tone.
 */
const TONE_DOT_COLOR: Record<PillTone, string> = {
  accent: 'var(--thinking)',
  danger: 'var(--danger-text)',
  info: 'var(--info-text)',
  muted: 'var(--tx3)',
  outline: 'var(--tx2)',
  success: 'var(--success-text)',
  warning: 'var(--warning-text)',
}

/**
 * Status as a colour token for the compact list dot — colour carries the
 * state in dense rows; the full pill is reserved for the detail header.
 */
export const getTriggerStatusColor = (trigger: TriggerState): string =>
  TONE_DOT_COLOR[getTriggerTone(trigger)]

export const getDeliveryTone = (status: AgentTriggerDeliveryRecord['status']): PillTone =>
  deliveryStatusSentence(status).tone

export const getDeliveryStatusColor = (status: AgentTriggerDeliveryRecord['status']): string =>
  TONE_DOT_COLOR[getDeliveryTone(status)]

export const TRIGGER_TYPE_ICON_NAMES: Record<AgentTriggerRecord['type'], IconName> = {
  document_changed: 'fileText',
  event: 'announcements',
  interval: 'refresh',
  manual: 'pointer',
  scheduled: 'clock',
  ticket_changed: 'columns',
  webhook: 'zap',
}

const getCronExpression = (config: Record<string, unknown>): string | undefined =>
  typeof config.cron === 'string' && config.cron.trim().length > 0
    ? config.cron
    : undefined

export const managedTriggerNameKey = (trigger: AgentTriggerRecord) => {
  switch (trigger.config?.managedMailSource) {
    case 'clients.reply': return 'managedSource.responder'
    case 'clients.service': return 'managedSource.service'
    case 'agent-email.inbound': return 'managedSource.inbound'
    default: return null
  }
}

export const getFormTriggerTypeLabel = (type: AgentTriggerRecord['type'], scheduleMode: ScheduleMode): string => {
  if (type === 'scheduled') return triggerText(scheduleMode === 'cron' ? 'typeLabels.cron' : 'typeLabels.oneOff')
  if (type === 'ticket_changed') return triggerText('typeLabels.ticketChanged')
  if (type === 'document_changed') return triggerText('typeLabels.documentChanged')
  return triggerText(`typeLabels.${type}`)
}

export const getTriggerTypeLabel = (trigger: AgentTriggerRecord): string => {
  if (trigger.watchState) return triggerText('watch.type')
  if (isEmailReceivedTrigger(trigger)) return triggerText('emailReceived.label')
  return getFormTriggerTypeLabel(trigger.type, getCronExpression(trigger.config ?? {}) ? 'cron' : 'once')
}

/**
 * A ticket trigger in one line, from its stored (resolved) config: how many
 * columns start work, or that it starts none. Column names need the board, so
 * the detail page names them; a list row counts them.
 */
export const getTicketTriggerSummary = (config: unknown): string => {
  const parsed = TicketChangedStoredConfigSchema.safeParse(config)
  if (!parsed.success) return triggerText('summary.configNeedsAttention')
  if (parsed.data.admission === 'manual') return triggerText('ticket.manual')
  if (parsed.data.admission === 'assignment_and_column') return triggerText('ticket.both')
  const columns = parsed.data.pickup?.columnIds.length ?? 0
  if (columns === 0) return triggerText('summary.ticketNone')
  return triggerText(columns === 1 ? 'summary.ticketOne' : 'summary.ticketMany', { count: columns })
}

export const isSentryTrigger = (
  trigger: Pick<AgentTriggerRecord, 'type'> & { config?: AgentTriggerRecord['config'] },
): boolean => trigger.type === 'webhook' && Boolean(trigger.config?.sentry)

/**
 * Whether "Run now" is offered. A ticket or document trigger acts on a
 * person's change — a move, a save — and an internal event's trigger on its
 * event: none has anything of its own to run, so the fire route refuses each
 * (`TICKET_TRIGGER_NOT_FIREABLE`, `DOCUMENT_TRIGGER_NOT_FIREABLE`,
 * `INTERNAL_EVENT_TRIGGER_NOT_FIREABLE`) and no surface offers it. A done
 * one-off is not offered it either: the route fires only an enabled, active
 * trigger, and a done one-off the editor made is stored turned off, so the
 * button would work for some and be refused for others.
 */
export const canRunTriggerNow = (
  trigger: Pick<AgentTriggerRecord, 'done' | 'status' | 'type'> & Partial<Pick<AgentTriggerRecord, 'watchState'>>
    & { config?: AgentTriggerRecord['config'] },
): boolean =>
  !trigger.done && !trigger.watchState
  && trigger.status === 'active' && trigger.type !== 'ticket_changed' && trigger.type !== 'document_changed'
  && !(trigger.type === 'event' && isInternalEventTriggerConfig(trigger.config))
  && !isEmailReceivedTrigger({ type: trigger.type, config: trigger.config })
  && !isSentryTrigger(trigger) && !trigger.config?.repositorySource && trigger.config?.untrustedInput === undefined

/**
 * Compact single-line description of when the trigger fires, for list rows.
 */
export const getScheduleSummary = (trigger: AgentTriggerRecord): string => {
  const config = trigger.config ?? {}
  const watch = trigger.watchState ? readArrivalWatch(config) : null
  if (watch) return getArrivalWatchSummary(watch)
  if (isEmailReceivedTrigger(trigger)) return triggerText('emailReceived.label')

  if (trigger.type === 'manual') return triggerText('summary.manual')
  if (trigger.type === 'webhook' && config.untrustedInput != null) return triggerText('intake.name')
  if (trigger.type === 'webhook') return triggerText(config.repositorySource ? 'repository.name' : 'summary.webhook')
  if (trigger.type === 'ticket_changed') return getTicketTriggerSummary(trigger.config)
  if (trigger.type === 'document_changed') return getDocumentTriggerSummary(trigger.config)

  if (trigger.type === 'event') {
    // A catalogue event reads as its label; one this build no longer knows, by its name.
    if (isInternalEventTriggerConfig(config)) {
      const entry = internalEventOfTrigger(trigger)
      return entry ? internalEventLabel(entry) : String(config.event)
    }
    const events = Array.isArray(config.events)
      ? config.events.filter(
          (value): value is string => typeof value === 'string' && value.trim().length > 0,
        )
      : []
    return events.length > 0
      ? triggerText('summary.onEvents', { events: events.join(', ') })
      : triggerText('summary.noEvents')
  }

  if (trigger.type === 'interval') {
    const minutes =
      typeof config.interval_minutes === 'number' ? config.interval_minutes : undefined
    return minutes ? triggerText('summary.everyMinutes', { count: minutes })
      : triggerText('summary.intervalUnset')
  }

  const cron = getCronExpression(config)
  if (cron) {
    return describeRepeatingSchedule(cron, typeof config.timezone === 'string' ? config.timezone : undefined)
  }

  // A done one-off has no time left to state; when it ran is its own fact.
  if (trigger.done) return triggerText('summary.oneOff')
  const relative = formatRelativeTime(trigger.nextRunAt)
  return trigger.nextRunAt
    ? triggerText('summary.once', { time: relative ?? formatTimestamp(trigger.nextRunAt) })
    : triggerText('summary.oneOffUnscheduled')
}

/**
 * An arrival watch in one line: what it waits for and until when. Its state
 * is the status pill's; this line stays true whichever state it is in.
 */
export const getArrivalWatchSummary = (watch: NonNullable<ReturnType<typeof readArrivalWatch>>): string => {
  const date = new Date(watch.until).toLocaleDateString(i18n.resolvedLanguage || 'en-GB', { dateStyle: 'medium' })
  if (watch.source === 'slack') return triggerText('watch.summary.slack', { date })
  return watch.from?.length
    ? triggerText('watch.summary.emailFrom', { date, from: watch.from.join(', ') })
    : triggerText('watch.summary.email', { date })
}

/** A watch is set up and changed by talking to the assistant; the trigger editor has no form for it. */
export const isArrivalWatch = (trigger: Pick<AgentTriggerRecord, 'watchState'>): boolean =>
  trigger.watchState !== undefined

/** Whether a watch has finished: arrived, ran out of time, or was stopped. Nothing is left to pause. */
export const isSettledArrivalWatch = (trigger: Pick<AgentTriggerRecord, 'watchState'>): boolean =>
  trigger.watchState === 'arrived' || trigger.watchState === 'ended'

export const getWorkflowInstallationLabel = (
  installation: WorkflowInstallationRecord,
  templatesById: Map<string, WorkflowTemplateRecord>,
): string => {
  const template = templatesById.get(installation.workflowTemplateId)
  if (template) {
    return `${template.name} · ${installation.id.slice(0, 8)}`
  }

  return triggerText('target.workflow', { id: installation.id.slice(0, 8) })
}

/** A target must distinguish identically named General channels in different visible projects. */
export const formatTriggerChannel = (channel: ChannelRecord): string => {
  if (channel.type === 'dm') return channel.label
  const name = '#' + channel.label
  return channel.scope === 'project' && channel.projectName ? channel.projectName + ' / ' + name : name
}

export const formatTriggerTarget = (
  trigger: Pick<
    AgentTriggerRecord,
    'agentId' | 'agentName' | 'targetChannelId' | 'workflowInstallationId'
  >,
  input: TriggerRegistryMaps,
): string => {
  if (trigger.agentId) {
    const agent = input.agentsById.get(trigger.agentId)
    const agentName = agent?.name ?? trigger.agentName
    const channel = trigger.targetChannelId
      ? input.channelsById.get(trigger.targetChannelId)
      : undefined
    if (agentName && channel) {
      return triggerText('target.agentInChannel', { agent: agentName, channel: formatTriggerChannel(channel) })
    }
    if (agentName) {
      return agentName
    }
    return triggerText('target.agent', { id: trigger.agentId.slice(0, 8) })
  }

  if (trigger.workflowInstallationId) {
    const installation = input.workflowInstallationsById.get(trigger.workflowInstallationId)
    if (installation) {
      return getWorkflowInstallationLabel(installation, input.workflowTemplatesById)
    }
    return triggerText('target.workflowLower', { id: trigger.workflowInstallationId.slice(0, 8) })
  }

  return triggerText('target.unassigned')
}

/** Event names configured on an event trigger (empty for other types). */
export const getTriggerEventNames = (trigger: AgentTriggerRecord): string[] =>
  trigger.type === 'event' && Array.isArray(trigger.config?.events)
    ? trigger.config.events.filter(
        (value): value is string => typeof value === 'string' && value.trim().length > 0,
      )
    : []

/**
 * Whether a recurring trigger folds quiet runs into a rolling status message.
 * Only meaningful for interval/scheduled triggers; other types always render
 * as "—" because every run is already its own message.
 */
export const getRollingStatusLabel = (trigger: AgentTriggerRecord): string | null => {
  if (trigger.type !== 'interval' && trigger.type !== 'scheduled') return null
  return trigger.config?.rollingStatus === true
    ? triggerText('summary.rolling')
    : triggerText('summary.eachRun')
}

/**
 * What a person should read when a schedule has stopped, and what they can do.
 *
 * The reason is a stable server code rather than a sentence, so the copy lives
 * here next to the rest of the trigger presentation. Before this the Triggers
 * page could show that a schedule was in ERROR but never why — the cause was
 * buried in the newest delivery row, which is how one production sweep stayed
 * broken and unexplained for nineteen days.
 */
const TRIGGER_HEALTH_KEYS: Record<string, string> = {
  uoa_identity_unverifiable: 'health.uoaIdentityUnverifiable',
  member_inactive: 'health.memberInactive',
  team_unreachable: 'health.teamUnreachable',
  channel_access_lost: 'health.channelAccessLost',
  agent_channel_access_lost: 'health.agentChannelAccessLost',
  launch_origin_invalid: 'health.launchOriginInvalid',
  document_trigger_access_lost: 'health.documentTriggerAccessLost',
  document_trigger_config_invalid: 'health.documentTriggerConfigInvalid',
  internal_event_authority_lost: 'health.internalEventAuthorityLost',
  internal_event_scope_gone: 'health.internalEventScopeGone',
  internal_event_config_invalid: 'health.internalEventConfigInvalid',
}

export const getTriggerHealthMessage = (
  trigger: Pick<AgentTriggerRecord, 'healthDetail' | 'healthReason' | 'scheduledFailures'>,
): string | null => {
  const circuit = trigger.scheduledFailures
  if (circuit?.lastError) return triggerText(`circuit.errors.${circuit.lastError}`)
  if (!trigger.healthReason) return null
  const key = TRIGGER_HEALTH_KEYS[trigger.healthReason]
  return key ? triggerText(key) : trigger.healthDetail ?? triggerText('health.stopped')
}
