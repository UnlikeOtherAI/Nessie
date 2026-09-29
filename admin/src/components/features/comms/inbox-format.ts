/**
 * The Inbox's dates and waits, in the reader's language. Pure, so each rule
 * is pinned by a test rather than by a screenshot.
 */

const sameDay = (left: Date, right: Date): boolean => left.toDateString() === right.toDateString()

/** A queue row's time: the clock today, "yesterday", then a short date. */
export const queueDateLabel = (value: string | null, locale: string, now: Date = new Date()): string => {
  if (!value) return ''
  const date = new Date(value)
  if (sameDay(date, now)) return new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date)
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (sameDay(date, yesterday)) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day')
  }
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(date)
}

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
