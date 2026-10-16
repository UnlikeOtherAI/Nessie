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

const formatDayLabel = (date: Date, locale: string, today: Date): string => {
  const yesterday = new Date(today)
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

  return feedFormatters(locale).day.format(date)
}

export const feedDayKey = (date: Date): string => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0'),
].join('-')

let formatters: { locale: string; day: Intl.DateTimeFormat; clock: Intl.DateTimeFormat } | undefined
const feedFormatters = (locale: string) => {
  if (formatters?.locale !== locale) {
    formatters = {
      locale,
      day: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
      clock: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    }
  }
  return formatters
}

export const formatClock = (value: string, locale = i18n.language): string =>
  feedFormatters(locale).clock.format(new Date(value))

export const buildFeedItems = (
  messages: ThreadMessageRecord[], locale = i18n.language, today = new Date(),
): FeedItem[] => {
  const items: FeedItem[] = []
  let previousDateKey: string | null = null

  for (const message of messages) {
    const date = new Date(message.createdAt)
    const dateKey = feedDayKey(date)
    if (dateKey !== previousDateKey) {
      items.push({ kind: 'date', key: dateKey, label: formatDayLabel(date, locale, today) })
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
  if (entry.role === 'assistant') {
    return personalAssistantDisplayName ?? messageAgent?.name ?? assistantFallbackName
  }

  if (entry.role === 'system') {
    return i18n.t('child.systemName', { ns: 'channels' })
  }

  // Prefer the message's embedded author so every sender shows their own name
  // (not the viewer's). Fall back to the viewer's name for optimistic messages
  // and any legacy row that predates author hydration.
  return entry.author?.displayName ?? meDisplayName
}
