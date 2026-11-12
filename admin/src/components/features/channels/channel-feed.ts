import { userDisplayLabel } from '../../../lib/user-display-label'
import type { ThreadMessageRecord, AgentRecord } from '../../../lib/api-client'
import i18n from '../../../i18n/i18n'

/**
 * The message feed as data: the optimistic rows the composer adds, the
 * date-separated item list the feed renders, and the two formatters every row
 * shares.
 */

export type OptimisticMessage = {
  clientId: string
  content: string
  createdAt: string
  status: 'sending' | 'failed'
}

export type FeedItem =
  | { kind: 'date'; key: string; label: string }
  | { kind: 'message'; message: ThreadMessageRecord }

const formatDayLabel = (value: string, locale: string): string => {
  const date = new Date(value)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)

  const sameDay = (left: Date, right: Date) =>
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()

  if (sameDay(date, today)) {
    return i18n.t('messageFeed.today', { lng: locale, ns: 'channels' })
  }

  if (sameDay(date, yesterday)) {
    return i18n.t('messageFeed.yesterday', { lng: locale, ns: 'channels' })
  }

  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

const formatDayKey = (value: string): string => {
  const date = new Date(value)
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}

export const formatClock = (value: string, locale = i18n.language): string =>
  new Date(value).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  })

export const buildFeedItems = (messages: ThreadMessageRecord[], locale = i18n.language): FeedItem[] => {
  const items: FeedItem[] = []
  let previousDateKey: string | null = null

  for (const message of messages) {
    const dateKey = formatDayKey(message.createdAt)
    const dateLabel = formatDayLabel(message.createdAt, locale)
    if (dateKey !== previousDateKey) {
      items.push({ kind: 'date', key: dateKey, label: dateLabel })
      previousDateKey = dateKey
    }
    items.push({ kind: 'message', message })
  }

  return items
}

/**
 * `messageAgent` is the caller's already-resolved author, not a map to look one
 * up in. It used to take the channel's `agentMap`, which comes from
 * `useAgents()`'s default scope and therefore omits every system-managed agent
 * — so an Agent Designer message fell through to the `'Agent'` last resort. The
 * lookup belongs at the call site, where the identity directory is reachable.
 */
export const getDisplayName = (
  entry: ThreadMessageRecord,
  meDisplayName: string,
  messageAgent: Pick<AgentRecord, 'name'> | null | undefined,
  assistantFallbackName = i18n.t('child.genericAgent', { ns: 'channels' }),
  personalAssistantDisplayName?: string,
): string => {
  const metadata = entry.metadata as Record<string, unknown> | null
  if (!entry.userId && !entry.agentId && metadata?.personalSmsPassive === true
    && typeof metadata.personalSmsSenderAddress === 'string') return metadata.personalSmsSenderAddress
  // An iMessage from the owner's Mac (docs/standards/imessage.md), labelled the same way.
  if (!entry.userId && !entry.agentId && metadata?.personalIMessagePassive === true
    && typeof metadata.personalIMessageSenderAddress === 'string') return metadata.personalIMessageSenderAddress
  if (entry.role === 'assistant') {
    return personalAssistantDisplayName ?? messageAgent?.name ?? assistantFallbackName
  }

  if (entry.role === 'system') {
    return i18n.t('child.systemName', { ns: 'channels' })
  }

  // An unavailable canonical author stays unnamed. Optimistic rows without
  // an author envelope still use the sender's current local display label.
  return entry.author ? userDisplayLabel(entry.author.displayName) : meDisplayName
}
