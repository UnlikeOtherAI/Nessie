/**
 * A repeating schedule's timing in words — "Weekdays at 09:00", "Every 15
 * minutes" — so a list row, an agent's Schedule tab and a trigger's page say
 * when it runs instead of printing its five-field timing expression
 * (docs/plans/2026-09-26-admin-ux-overhaul.md §9). The expression itself stays
 * editable under the editor's Advanced fold; a shape these words do not cover
 * reads as "On a repeating schedule" rather than as the expression.
 */

export const CUSTOM_SCHEDULE_WORDS = 'On a repeating schedule'

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

const inRange = (value: string, min: number, max: number): boolean =>
  /^\d{1,2}$/u.test(value) && Number(value) >= min && Number(value) <= max

const clock = (hour: number, minute: number): string =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

const ordinal = (day: number): string => {
  const tens = day % 100
  if (tens >= 11 && tens <= 13) return `${day}th`
  const suffix = ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'
  return `${day}${suffix}`
}

const joinWords = (words: readonly string[]): string =>
  words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`

const every = (field: string): number | null => {
  const match = /^\*\/(\d{1,2})$/u.exec(field)
  return match ? Number(match[1]) : null
}

const weekdays = (field: string): string | null => {
  if (field === '1-5') return 'Weekdays'
  if (['0,6', '6,0', '6,7', '6-7'].includes(field)) return 'Weekends'
  const days = field.split(',')
  if (!days.every((day) => inRange(day, 0, 7))) return null
  const names = [...new Set(days.map((day) => DAY_NAMES[Number(day) % 7] ?? ''))]
  return `Every ${joinWords(names)}`
}

const describeFields = ([minute, hour, dayOfMonth, month, dayOfWeek]: readonly string[]): string => {
  if (minute === undefined || hour === undefined || dayOfMonth === undefined
    || month === undefined || dayOfWeek === undefined) return CUSTOM_SCHEDULE_WORDS
  const anyDay = dayOfMonth === '*' && month === '*' && dayOfWeek === '*'

  const minutes = every(minute)
  if (hour === '*' && anyDay && (minute === '*' || minutes !== null)) {
    const step = minutes ?? 1
    return step === 1 ? 'Every minute' : `Every ${step} minutes`
  }
  if (!inRange(minute, 0, 59)) return CUSTOM_SCHEDULE_WORDS
  const past = Number(minute)

  if (hour === '*' && anyDay) return past === 0 ? 'Every hour, on the hour' : `Every hour at ${past} minutes past`
  const hours = every(hour)
  if (hours !== null && anyDay) {
    const step = hours === 1 ? 'Every hour' : `Every ${hours} hours`
    return past === 0 ? step : `${step}, at ${past} minutes past`
  }
  if (!inRange(hour, 0, 23) || month !== '*') return CUSTOM_SCHEDULE_WORDS

  const at = clock(Number(hour), past)
  if (dayOfMonth === '*' && dayOfWeek === '*') return `Every day at ${at}`
  if (dayOfMonth === '*') {
    const days = weekdays(dayOfWeek)
    return days ? `${days} at ${at}` : CUSTOM_SCHEDULE_WORDS
  }
  if (dayOfWeek === '*' && inRange(dayOfMonth, 1, 31)) {
    return `On the ${ordinal(Number(dayOfMonth))} of every month at ${at}`
  }
  return CUSTOM_SCHEDULE_WORDS
}

/** When a repeating schedule runs, in words, with its time zone when it names one. */
export const describeRepeatingSchedule = (expression: string, timezone?: string): string => {
  const fields = expression.trim().split(/\s+/u)
  const words = fields.length === 5 ? describeFields(fields) : CUSTOM_SCHEDULE_WORDS
  const zone = timezone?.trim()
  return zone ? `${words} (${zone})` : words
}
