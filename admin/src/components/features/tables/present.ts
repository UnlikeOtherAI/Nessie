import { TABLE_FIXED_LIMITS, type TableActorDisplay } from '@nessie/schemas'
import i18n from '../../../i18n/i18n'

// How a table's facts read: who did something, when, and how many.

const DAY_MS = 86_400_000

const locale = (): string => i18n.resolvedLanguage ?? i18n.language

/** A person's or agent's name as resolved when read; Nessie itself; "Someone" when the name is gone. */
export const actorName = (actor: TableActorDisplay | null | undefined): string => {
  if (actor?.kind === 'system') return i18n.t('tables:actors.system')
  return actor?.name?.trim() || i18n.t('tables:actors.someone')
}

/** `4,340`, in the reader's own digits and separators. */
export const formatCount = (count: number): string => new Intl.NumberFormat(locale()).format(count)

/** "2 hours ago", "yesterday", then the date. */
export const formatAgo = (value: string, now = Date.now()): string => {
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return ''
  const minutes = Math.round((at - now) / 60_000)
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })
  if (Math.abs(minutes) < 1) return format.format(0, 'minute')
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return format.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 7) return format.format(days, 'day')
  return formatDay(value)
}

/** "12 November", with the year only when it is not this one. */
export const formatDay = (value: string | number, now = Date.now()): string => {
  const date = new Date(value)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return new Intl.DateTimeFormat(locale(), {
    day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date)
}

/** The last day something deleted at `deletedAt` can still be restored. */
export const restorableUntil = (deletedAt: string): number =>
  Date.parse(deletedAt) + TABLE_FIXED_LIMITS.binRetentionDays * DAY_MS
