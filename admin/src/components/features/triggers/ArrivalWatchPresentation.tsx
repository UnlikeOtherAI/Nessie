import { readArrivalWatch } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import { useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import type { KeyValueItem } from '../../shared/KeyValueList'
import { formatTimestamp } from './trigger-presentation'

type WatchFilter = { connectionId?: unknown; conversationId?: unknown; threadId?: unknown }

/**
 * An arrival watch's facts on its own page (docs/standards/arrival-watches.md):
 * what it watches, in which account, from whom and where, what the assistant
 * does when it arrives, until when, and whether it wakes once or every time.
 * Each is something the person checks before keeping or stopping the watch.
 * The email account is named from the list the email trigger setup reads.
 */
export const useArrivalWatchFacts = (trigger: AgentTriggerRecord): KeyValueItem[] => {
  const { t } = useTranslation('triggers')
  const watch = trigger.watchState ? readArrivalWatch(trigger.config) : null
  const email = watch?.source === 'email'
  const options = useEmailTriggerSetupOptions(trigger.agentId ?? undefined, email)
  if (!watch) return []
  const filter = (trigger.config?.filter ?? {}) as WatchFilter
  const account = email && typeof filter.connectionId === 'string'
    ? options.data?.accounts.find(row => row.account.id === filter.connectionId) : undefined
  const where = typeof filter.threadId === 'string' ? t(email ? 'watch.where.emailThread' : 'watch.where.slackThread')
    : typeof filter.conversationId === 'string' ? t('watch.where.slackConversation') : null
  const instructions = typeof trigger.config?.prompt === 'string' ? trigger.config.prompt : null
  return [
    { label: t('watch.facts.source'), value: t(email ? 'watch.source.email' : 'watch.source.slack') },
    ...(email ? [{ label: t('emailReceived.mailbox'), value: account?.label ?? (options.isLoading ? '…'
      : t(options.isError ? 'emailReceived.sourceError' : 'emailReceived.sourceUnavailable')) }] : []),
    ...(email && watch.from?.length ? [{ label: t('watch.facts.from'), value: watch.from.join(', ') }] : []),
    ...(where ? [{ label: t('watch.facts.where'), value: where }] : []),
    ...(instructions ? [{ label: t('watch.facts.instructions'), value: instructions }] : []),
    { label: t('watch.facts.until'), value: formatTimestamp(watch.until) },
    { label: t('watch.facts.wakes'), value: t(watch.repeat ? 'watch.wakes.every' : 'watch.wakes.first') },
  ]
}
