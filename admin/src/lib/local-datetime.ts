export const formatMoment = (iso: string, locale: string | undefined): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

/** The browser's own zone, named the way a person reads it: "Europe/Prague". */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** A datetime-local input's value, in the browser's own zone. */
export const toLocalInput = (iso: string): string => {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export const fromLocalInput = (value: string): string | null => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export const localMorning = (now: number, days: number): string => {
  const date = new Date(now)
  date.setDate(date.getDate() + days)
  date.setHours(9, 0, 0, 0)
  return date.toISOString()
}

export const t3SnoozeChoices = (now: number) => {
  const day = new Date(now).getDay()
  return {
    in3Hours: new Date(now + 3 * 3600_000).toISOString(),
    tomorrow: day === 0 ? null : localMorning(now, 1),
    monday: localMorning(now, (8 - day) % 7 || 7),
  }
}

export const formatLocalWake = (iso: string, locale: string | undefined, now = Date.now()) => {
  const date = new Date(iso)
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', hour: 'numeric', minute: '2-digit' }
  if (date.getTime() - now >= 7 * 86_400_000) return formatMoment(iso, locale)
  return new Intl.DateTimeFormat(locale, options).format(date)
}
