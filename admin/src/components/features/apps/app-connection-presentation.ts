import type { AppConnectionStatus, AppConnectionSummaryRecord } from '@nessie/schemas'
import i18n from '../../../i18n/i18n'
import { appText } from './app-i18n'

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
    && (connection.status === 'error' || connection.status === 'expired')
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
  tone: 'accent' | 'danger' | 'muted' | 'success' | 'warning'
}

/**
 * Outcome, not mechanism: a person reading "Needs reconnect" knows what to do,
 * where "token expired" only tells them what broke.
 */
export const connectionStatusPill = (status: AppConnectionStatus): ConnectionStatusPill => {
  const entry: Record<AppConnectionStatus, [string, ConnectionStatusPill['tone']]> = {
    connecting: ['app.connecting', 'accent'],
    connected: ['app.connected', 'success'],
    expired: ['app.needsReconnect', 'warning'],
    error: ['detail.connectionError', 'danger'],
    disabled: ['app.turnedOff', 'muted'],
  }
  const [key, tone] = entry[status]
  return { label: appText(key), tone }
}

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
  const locale = i18n.language ?? 'en-GB'
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour')
  if (elapsed < 30 * DAY) return relative.format(-Math.floor(elapsed / DAY), 'day')
  const date = new Date(at).toLocaleDateString(locale)
  return appText('detail.connectedOn', { date })
}
