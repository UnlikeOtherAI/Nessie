import type { CommsOverviewQueueTab, CommsOverviewTrendDays } from '@nessie/schemas'
import type { PresenceState } from '../../../../lib/api-client'

/**
 * The Clients Dashboard's reading of its URL state and its number formats.
 * Pure, so each rule is pinned by a test rather than by a screenshot.
 */

export const DASHBOARD_RANGES: readonly CommsOverviewTrendDays[] = [7, 14, 30]
export const DASHBOARD_TABS: readonly CommsOverviewQueueTab[] = ['open', 'assigned', 'unassigned']
export const MEMBER_STATUSES: readonly PresenceState[] = ['online', 'away', 'offline']
export const DASHBOARD_PAGE_SIZE = 5

export const readDashboardRange = (value: string | null): CommsOverviewTrendDays =>
  DASHBOARD_RANGES.find((days) => String(days) === value) ?? 14

export const readDashboardTab = (value: string | null): CommsOverviewQueueTab =>
  DASHBOARD_TABS.find((tab) => tab === value) ?? 'open'

export const readMemberStatus = (value: string | null): PresenceState | '' =>
  MEMBER_STATUSES.find((status) => status === value) ?? ''

export const readPage = (value: string | null): number => {
  const page = Number(value)
  return Number.isSafeInteger(page) && page >= 1 ? page : 1
}

/** A reply wait as "152d 10h 5m", in the reader's language and units. */
export const formatWait = (sinceIso: string, now: number, locale: string): string => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(sinceIso)) / 60_000))
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const unit = (value: number, name: 'day' | 'hour' | 'minute') =>
    new Intl.NumberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'narrow' }).format(value)
  return [
    days > 0 ? unit(days, 'day') : null,
    days > 0 || hours > 0 ? unit(hours, 'hour') : null,
    unit(minutes % 60, 'minute'),
  ].filter(Boolean).join(' ')
}

/** Change against the preceding period, or null when that period had none. */
export const trendDelta = (current: number, previous: number): number | null =>
  previous === 0 ? null : (current - previous) / previous

export const formatDelta = (delta: number, locale: string): string =>
  new Intl.NumberFormat(locale, {
    style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(delta)

export const formatShare = (count: number, total: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    .format(total === 0 ? 0 : count / total)

/** "GMT+02:00" for the zone at `now`; plain "GMT" for UTC itself. */
export const timeZoneOffsetLabel = (timeZone: string, now: Date): string =>
  new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
    .formatToParts(now).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'

/** A trend day ("2026-09-15") as the axis reads it ("15 Sep"). */
export const formatTrendDay = (date: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`))

const PRESENCE_RANK: Record<PresenceState, number> = { online: 0, away: 1, offline: 2 }

/** Online first, then away, then offline; busier people first; then by name. */
export const sortTeamMembers = <T extends { label: string; openAssigned: number }>(
  members: readonly T[],
  presenceOf: (member: T) => PresenceState,
  locale: string,
): T[] => [...members].sort((a, b) =>
  PRESENCE_RANK[presenceOf(a)] - PRESENCE_RANK[presenceOf(b)]
  || b.openAssigned - a.openAssigned
  || a.label.localeCompare(b.label, locale))

export const pageOf = <T>(items: readonly T[], page: number): { rows: T[]; page: number; pageCount: number } => {
  const pageCount = Math.max(1, Math.ceil(items.length / DASHBOARD_PAGE_SIZE))
  const current = Math.min(Math.max(1, page), pageCount)
  return {
    rows: items.slice((current - 1) * DASHBOARD_PAGE_SIZE, current * DASHBOARD_PAGE_SIZE),
    page: current,
    pageCount,
  }
}
