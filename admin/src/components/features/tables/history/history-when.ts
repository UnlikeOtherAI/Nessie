import { formatDay } from '../present'

/** When a change happened, as the drawer says it: "13:40" today, "yesterday", then the date. */
export const historyWhen = (at: string, locale: string, now = Date.now()): string => {
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date(now)
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  const days = Math.round((startOf(today) - startOf(date)) / 86_400_000)
  if (days <= 0) return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
  if (days === 1) return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-1, 'day')
  return formatDay(at, now)
}
