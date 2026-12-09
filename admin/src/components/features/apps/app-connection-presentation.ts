import type { AppConnectionStatus, AppConnectionSummaryRecord } from '@nessie/schemas'
import { connectionStatusSentence, type StatusTone } from '../../../lib/status-sentences'
import { appText } from '../../../i18n/apps'
import i18n from '../../../i18n/i18n'

export type AppConnectionRecoveryAction = 'reconnect' | 'refresh_capabilities'

/**
 * The row only offers the two remedies the server authorised for this specific
 * account. A visible account is not necessarily an account someone may repair.
 */
export const connectionRecoveryActions = (
  connection: Pick<
    AppConnectionSummaryRecord,
    'canReconnect' | 'canRefreshCapabilities' | 'status'
  >,
): AppConnectionRecoveryAction[] => {
  const actions: AppConnectionRecoveryAction[] = []
  if (
    connection.canReconnect
    && (connection.status === 'error' || connection.status === 'expired' || connection.status === 'connecting')
  ) {
    actions.push('reconnect')
  }
  if (connection.canRefreshCapabilities) actions.push('refresh_capabilities')
  return actions
}

/**
 * A connected account, said in words a person recognises.
 *
 * "Install scope" is the internal model; what somebody actually wants to know
 * is who else this account works for. "Instance", "credential", "transport" and
 * "token" appear nowhere.
 *
 * Who an account works for is `AppConnectionSummaryRecord.displayName`, worded
 * once by the server (`@nessie/mcp-manage` `presentAppConnection`). A second
 * map here drifted from it word for word — "Just me" above "Just you", and a
 * system install reading "Everyone on this instance" above "Managed by
 * Nessie" — so the row now renders the server's name and nothing restates it.
 */

export type ConnectionStatusPill = {
  label: string
  /** The whole sentence, with the remedy — the pill's title. */
  sentence: string
  tone: StatusTone
}

/**
 * Outcome, not mechanism, in the five words everything connected is said in
 * (`lib/status-sentences.ts`): a person reading "Needs attention: sign in
 * again" knows what to do, where "token expired" only tells them what broke.
 */
export const connectionStatusPill = (status: AppConnectionStatus): ConnectionStatusPill =>
  connectionStatusSentence(status)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * How long this account has been working, at the resolution that matters. An
 * exact timestamp answers no question a member has; "3 days ago" answers "is
 * this still live?".
 */
export const connectionConnectedLabel = (
  connection: Pick<AppConnectionSummaryRecord, 'lastConnectedAt'>,
  now: number,
): string | null => {
  if (!connection.lastConnectedAt) return null
  const at = Date.parse(connection.lastConnectedAt)
  if (Number.isNaN(at)) return null

  const elapsed = Math.max(0, now - at)
  if (elapsed < MINUTE) return appText('detail.connectedJustNow')
  const relative = (value: number, unit: Intl.RelativeTimeFormatUnit): string => {
    const locale = i18n.resolvedLanguage ?? i18n.language
    const relativeTime = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-value, unit)
    return appText('detail.connectedAgo', { time: relativeTime })
  }
  if (elapsed < HOUR) {
    const minutes = Math.floor(elapsed / MINUTE)
    return relative(minutes, 'minute')
  }
  if (elapsed < DAY) {
    const hours = Math.floor(elapsed / HOUR)
    return relative(hours, 'hour')
  }
  const days = Math.floor(elapsed / DAY)
  if (days < 30) return relative(days, 'day')
  return appText('detail.connectedOn', { date: connection.lastConnectedAt.slice(0, 10) })
}
