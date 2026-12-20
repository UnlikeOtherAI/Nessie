/**
 * The Inbox's dates and waits, in the reader's language. Pure, so each rule
 * is pinned by a test rather than by a screenshot.
 */

const startOfDay = (value: Date): Date => new Date(value.getFullYear(), value.getMonth(), value.getDate())

/** Whole calendar days from `date`'s day back to `now`'s, in the reader's own time zone. */
const daysAgo = (date: Date, now: Date): number =>
  Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / 86_400_000)

/** "yesterday" as the start of a label: "Yesterday", "Včera". */
const capitalised = (value: string, locale: string): string =>
  value.charAt(0).toLocaleUpperCase(locale) + value.slice(1)

/**
 * A queue row's time, as Respond.io prints it: the clock today, "Yesterday",
 * the weekday within the past week, then a short date — with its year once it
 * is not this year's.
 */
export const queueDateLabel = (value: string | null, locale: string, now: Date = new Date()): string => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const days = daysAgo(date, now)
  if (days === 0) return new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date)
  if (days === 1) {
    return capitalised(new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day'), locale)
  }
  if (days > 1 && days < 7) return new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)
  return new Intl.DateTimeFormat(locale, date.getFullYear() === now.getFullYear()
    ? { day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
}

/** An unread count as a badge says it: the number, and "99+" beyond. */
export const unreadBadgeLabel = (count: number): string => count > 99 ? '99+' : String(count)

/** The full date and time, for a title a person can hover. */
export const fullDateLabel = (value: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))

/** A clock time alone, for a timeline group's meta line. */
export const timeLabel = (value: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(value))

/** How long a reply has waited, in its largest whole unit: "2d", "5h", "12m". */
export const formatWaitShort = (sinceIso: string, now: number, locale: string): string => {
  const minutes = Math.max(0, Math.floor((now - Date.parse(sinceIso)) / 60_000))
  const [value, unit] = minutes >= 1440 ? [Math.floor(minutes / 1440), 'day' as const]
    : minutes >= 60 ? [Math.floor(minutes / 60), 'hour' as const]
      : [minutes, 'minute' as const]
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'narrow' }).format(value)
}
