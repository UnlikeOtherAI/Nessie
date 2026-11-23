import i18n from '../i18n/i18n'
import { triggerText } from './trigger-text'

/**
 * A repeating schedule's timing in words, shared by trigger and agent surfaces.
 * Read at use: a constant would be worded in whatever language was loaded when
 * this module happened to be imported.
 */
export const customScheduleWords = (): string => triggerText('schedule.custom')

const DAY_KEYS = [
  'schedule.days.sunday', 'schedule.days.monday', 'schedule.days.tuesday',
  'schedule.days.wednesday', 'schedule.days.thursday', 'schedule.days.friday',
  'schedule.days.saturday',
] as const

const inRange = (value: string, min: number, max: number): boolean =>
  /^\d{1,2}$/u.test(value) && Number(value) >= min && Number(value) <= max

const clock = (hour: number, minute: number): string =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

const ordinal = (day: number): string => {
  const locale = (i18n.resolvedLanguage || 'en-GB').split('-')[0]
  let suffix: string
  if (locale === 'en') {
    const tens = day % 100
    suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'
  } else if (locale === 'fr') suffix = day === 1 ? 'er' : 'e'
  else if (locale === 'de') suffix = '.'
  else if (locale === 'cs') suffix = '.'
  else suffix = 'º'
  return triggerText('schedule.ordinal', { day, suffix })
}

const joinWords = (words: readonly string[]): string =>
  new Intl.ListFormat(i18n.resolvedLanguage || 'en-GB', { style: 'long', type: 'conjunction' }).format(words)

const every = (field: string): number | null => {
  const match = /^\*\/(\d{1,2})$/u.exec(field)
  return match ? Number(match[1]) : null
}

const weekdays = (field: string): string | null => {
  if (field === '1-5') return triggerText('schedule.weekdays')
  if (['0,6', '6,0', '6,7', '6-7'].includes(field)) return triggerText('schedule.weekends')
  const days = field.split(',')
  if (!days.every((day) => inRange(day, 0, 7))) return null
  const names = [...new Set(days.map((day) => triggerText(DAY_KEYS[Number(day) % 7] ?? DAY_KEYS[0])))]
  return triggerText('schedule.everyDays', { days: joinWords(names) })
}

const CUSTOM_SENTINEL = '__custom_schedule__'

const describeFields = ([minute, hour, dayOfMonth, month, dayOfWeek]: readonly string[]): string => {
  if (minute === undefined || hour === undefined || dayOfMonth === undefined
    || month === undefined || dayOfWeek === undefined) return CUSTOM_SENTINEL
  const anyDay = dayOfMonth === '*' && month === '*' && dayOfWeek === '*'

  const minutes = every(minute)
  if (hour === '*' && anyDay && (minute === '*' || minutes !== null)) {
    const step = minutes ?? 1
    return step === 1 ? triggerText('schedule.everyMinute') : triggerText('schedule.everyMinutes', { count: step })
  }
  if (!inRange(minute, 0, 59)) return CUSTOM_SENTINEL
  const past = Number(minute)

  if (hour === '*' && anyDay) {
    return past === 0
      ? triggerText('schedule.everyHourOnTheHour')
      : triggerText('schedule.everyHourAtPast', { minute: past })
  }
  const hours = every(hour)
  if (hours !== null && anyDay) {
    const step = hours === 1
      ? triggerText('schedule.everyHour')
      : triggerText('schedule.everyHours', { count: hours })
    return past === 0 ? step : triggerText('schedule.withMinutePast', { schedule: step, minute: past })
  }
  if (!inRange(hour, 0, 23) || month !== '*') return CUSTOM_SENTINEL

  const at = clock(Number(hour), past)
  if (dayOfMonth === '*' && dayOfWeek === '*') return triggerText('schedule.everyDayAt', { time: at })
  if (dayOfMonth === '*') {
    const days = weekdays(dayOfWeek)
    return days ? triggerText('schedule.daysAt', { days, time: at }) : CUSTOM_SENTINEL
  }
  if (dayOfWeek === '*' && inRange(dayOfMonth, 1, 31)) {
    return triggerText('schedule.monthlyOrdinal', { ordinal: ordinal(Number(dayOfMonth)), time: at })
  }
  return CUSTOM_SENTINEL
}

/** True when the expression needs the custom-timing editor. */
export const isCustomScheduleExpression = (expression: string): boolean => {
  const fields = expression.trim().split(/\s+/u)
  return fields.length !== 5 || describeFields(fields) === CUSTOM_SENTINEL
}

/** When a repeating schedule runs, in words, with its time zone when named. */
export const describeRepeatingSchedule = (expression: string, timezone?: string): string => {
  const fields = expression.trim().split(/\s+/u)
  const words = fields.length === 5 ? describeFields(fields) : CUSTOM_SENTINEL
  const schedule = words === CUSTOM_SENTINEL ? customScheduleWords() : words
  const zone = timezone?.trim()
  return zone ? triggerText('schedule.withTimezone', { schedule, timezone: zone }) : schedule
}
