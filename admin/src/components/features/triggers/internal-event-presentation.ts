import {
  INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON,
  InternalEventDeliveryPayloadSchema,
  internalEventByName,
  isInternalEventTriggerConfig,
  type InternalEventDefinition,
} from '@nessie/schemas'

import type { AgentTriggerRecord } from '../../../lib/api-client'
import i18n from '../../../i18n/i18n'
import { triggerText } from '../../../lib/trigger-text'

/**
 * How an internal event's trigger reads on the Schedules and triggers page
 * (docs/standards/internal-events.md → "The admin"): the event by its label,
 * and what each delivery decided, in words. A delivery carries metadata only
 * — never the payload — so its line names what the fire did, not what it was
 * about.
 */

/** The catalogue event a trigger listens to, or null for an open event trigger or any other type. */
export const internalEventOfTrigger = (
  trigger: Pick<AgentTriggerRecord, 'config' | 'type'>,
): InternalEventDefinition | null => {
  if (trigger.type !== 'event' || !isInternalEventTriggerConfig(trigger.config)) return null
  return internalEventByName(String(trigger.config['event']))
}

/** Whether a trigger listens to a catalogue event — whether or not this build knows the event. */
export const isInternalEventTrigger = (trigger: Pick<AgentTriggerRecord, 'config' | 'type'>): boolean =>
  trigger.type === 'event' && isInternalEventTriggerConfig(trigger.config)

/** A catalogue string key, in the triggers namespace, falling back to what the entry says in English. */
export const internalEventText = (key: string, fallback: string, values: Record<string, string> = {}): string =>
  i18n.isInitialized ? i18n.t(key, { ns: 'triggers', defaultValue: fallback, ...values }) : fallback

/** The event's own words: its label, and what it does. */
export const internalEventLabel = (entry: InternalEventDefinition): string =>
  internalEventText(entry.labelKey, entry.name)

export const internalEventDescription = (entry: InternalEventDefinition): string =>
  internalEventText(entry.descriptionKey, entry.description)

/** The subject a thread is opened for, as the trigger page names it ("request", "conversation"). */
export const internalEventSubject = (entry: InternalEventDefinition): string =>
  internalEventText(`internalEvents.${entry.name}.subject`, entry.subjectNoun)

const HEALTH_KEYS: Record<string, string> = {
  agent_channel_access_lost: 'health.agentChannelAccessLost',
  internal_event_authority_lost: 'health.internalEventAuthorityLost',
  internal_event_config_invalid: 'health.internalEventConfigInvalid',
  internal_event_scope_gone: 'health.internalEventScopeGone',
}

/**
 * An internal event's delivery on its trigger's page: the skip sentence the
 * event gives, or the health sentence of a fire that stopped the trigger, or
 * what the wake did. Null for any other trigger's payload.
 */
export const internalEventDeliveryLine = (payload: unknown): string | null => {
  const parsed = InternalEventDeliveryPayloadSchema.safeParse(payload)
  if (!parsed.success) return null
  const delivery = parsed.data
  if (delivery.outcome === 'skipped') {
    const reason = delivery.skipReason ?? ''
    const entry = internalEventByName(delivery.event)
    if (reason === INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON) {
      return triggerText('delivery.wakeLimit', { subject: entry ? internalEventSubject(entry) : triggerText('delivery.subject') })
    }
    const own = entry?.skipReasons[reason]
    if (own) return internalEventText(`internalEvents.${delivery.event}.skip.${reason}`, own)
    const health = HEALTH_KEYS[reason]
    return health ? triggerText(health) : reason
  }
  return triggerText(`delivery.${delivery.outcome}`)
}
