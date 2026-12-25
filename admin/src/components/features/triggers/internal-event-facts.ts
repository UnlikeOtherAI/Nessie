import { useTranslation } from 'react-i18next'
import { createElement } from 'react'

import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { KeyValueItem } from '../../shared/KeyValueList'
import { BoardIssueSourceFact } from './BoardIssueSourceFact'
import { instructionsOf } from './internal-event-forms/InternalEventInstructionsField'
import {
  internalEventDescription,
  internalEventLabel,
  internalEventOfTrigger,
  internalEventSubject,
  internalEventText,
  isInternalEventTrigger,
} from './internal-event-presentation'

export function issueSourceIds(trigger: AgentTriggerRecord) {
  const entry = internalEventOfTrigger(trigger)
  // Source names are loaded by the event's own form and detail surface, not
  // copied into durable trigger config where a repository rename would drift.
  const projectId = entry?.name === 'board.issue_arrived' && typeof trigger.config['projectId'] === 'string'
    ? trigger.config['projectId'] : undefined
  const sourceId = projectId && typeof trigger.config['sourceId'] === 'string' ? trigger.config['sourceId'] : undefined
  return { projectId, sourceId }
}

/**
 * What an internal event's trigger listens to, named, on its own page — the
 * scope as a person knows it. One reader per scope kind: an organisation-wide
 * event listens to the whole organisation, unless its own words
 * (`internalEvents.<name>.listensTo`) say what narrows it — a newsletter's
 * follow-up agent hears only of the campaigns it was chosen for; the Clients
 * binding adds its channel's label and provider here.
 */
const useInternalEventScopeFacts = (trigger: AgentTriggerRecord): KeyValueItem[] => {
  const { t } = useTranslation('triggers')
  const entry = internalEventOfTrigger(trigger)
  const { projectId, sourceId } = issueSourceIds(trigger)
  if (sourceId && projectId) return [{ label: t('facts.listensTo'),
    value: createElement(BoardIssueSourceFact, { projectId, sourceId }) }]
  if (!entry || entry.scope) return []
  return [{
    label: t('facts.listensTo'),
    value: internalEventText(`internalEvents.${entry.name}.listensTo`, t('facts.wholeOrganisation')),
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
  const limits = entry.name === 'board.issue_arrived' ? undefined : entry.subjectWakeLimits
  return [
    { label: t('facts.event'), value: internalEventLabel(entry) },
    { label: t('facts.eventDoes'), value: internalEventDescription(entry) },
    ...scope,
    ...(entry.name === 'board.issue_arrived'
      ? [{ label: t('fields.instructions'), value: instructionsOf(trigger.config) }]
      : []),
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
    ...(entry.trust === 'untrusted' && entry.name !== 'board.issue_arrived'
      ? [{ label: t('facts.received'), value: t('facts.untrusted') }] : []),
    ...(mode === 'suggest' || mode === 'automatic'
      ? [{ label: t('facts.mode'), value: t(mode === 'suggest' ? 'fields.modeSuggest' : 'fields.modeAutomatic') }]
      : []),
  ]
}
