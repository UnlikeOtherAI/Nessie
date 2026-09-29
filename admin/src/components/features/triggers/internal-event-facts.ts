import { useTranslation } from 'react-i18next'

import { useCommsEndpoints } from '../../../facades/comms/hooks'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { KeyValueItem } from '../../shared/KeyValueList'
import { providerName } from '../comms/provider-names'
import {
  internalEventDescription,
  internalEventLabel,
  internalEventOfTrigger,
  internalEventSubject,
  isInternalEventTrigger,
} from './internal-event-presentation'

/**
 * What an internal event's trigger listens to, named, on its own page — the
 * scope as a person knows it. One reader per scope kind: an organisation-wide
 * event listens to the whole organisation; a Clients channel by its label and
 * provider, when the viewer can see it, else as "a Clients channel".
 */
const useInternalEventScopeFacts = (trigger: AgentTriggerRecord): KeyValueItem[] => {
  const { t } = useTranslation('triggers')
  const { t: tComms } = useTranslation('comms')
  const entry = internalEventOfTrigger(trigger)
  const endpoints = useCommsEndpoints({ enabled: entry?.scope?.kind === 'comms_endpoint' })
  if (!entry) return []
  if (!entry.scope) return [{ label: t('facts.listensTo'), value: t('facts.wholeOrganisation') }]
  const ref = trigger.config[entry.scope.configKey]
  const endpoint = endpoints.data?.endpoints.find((candidate) => candidate.id === ref)
  return [{
    label: t('facts.listensTo'),
    value: endpoint
      ? t('facts.clientsChannel', { label: endpoint.label, provider: providerName(tComms, endpoint.provider) })
      : t('facts.aClientsChannel'),
  }]
}

/**
 * An internal event's trigger's facts: the event and what it does, what it
 * listens to, where its threads open, how it treats what it receives, and its
 * mode where its settings have one. Empty for any other trigger.
 */
export const useInternalEventFacts = (trigger: AgentTriggerRecord): KeyValueItem[] => {
  const { t } = useTranslation('triggers')
  const scope = useInternalEventScopeFacts(trigger)
  if (!isInternalEventTrigger(trigger)) return []
  const entry = internalEventOfTrigger(trigger)
  if (!entry) return [{ label: t('facts.event'), value: String(trigger.config['event']) }]
  const mode = trigger.config['mode']
  const limits = entry.subjectWakeLimits
  return [
    { label: t('facts.event'), value: internalEventLabel(entry) },
    { label: t('facts.eventDoes'), value: internalEventDescription(entry) },
    ...scope,
    {
      label: t('facts.threads'),
      value: entry.threads === 'per_subject'
        ? t('facts.subjectThreads', { subject: internalEventSubject(entry) })
        : t('facts.fixedThread'),
    },
    ...(limits
      ? [{
          label: t('facts.wakeLimit'),
          value: t('facts.wakeLimitValue', {
            perHour: limits.perHour, perDay: limits.perDay, subject: internalEventSubject(entry),
          }),
        }]
      : []),
    ...(entry.trust === 'untrusted' ? [{ label: t('facts.received'), value: t('facts.untrusted') }] : []),
    ...(mode === 'suggest' || mode === 'automatic'
      ? [{ label: t('facts.mode'), value: t(mode === 'suggest' ? 'fields.modeSuggest' : 'fields.modeAutomatic') }]
      : []),
  ]
}
