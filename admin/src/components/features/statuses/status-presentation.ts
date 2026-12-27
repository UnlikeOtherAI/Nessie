import type { UserStatusScheduleRecord } from '../../../lib/api-client'
import i18n from '../../../i18n/i18n'

/** How a status's schedules are read back to the person. */

export const dayLabels = (locale = i18n.resolvedLanguage ?? 'en-GB') => {
  // Day 0 is Sunday everywhere. Reading the UTC reference dates in a zone
  // west of Greenwich would label each button with the preceding weekday.
  const formatter = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' })
  return Array.from({ length: 7 }, (_, day) => formatter.format(Date.UTC(2024, 0, 7 + day)))
}

export const toIsoFromLocal = (value: string) =>
  value ? new Date(value).toISOString() : null

export const scheduleGroupKey = (schedule: UserStatusScheduleRecord) => JSON.stringify([
  schedule.kind,
  schedule.label ?? '',
  schedule.startTime ?? '',
  schedule.endTime ?? '',
  schedule.timezone,
  schedule.startsAt ?? '',
  schedule.endsAt ?? '',
])

export const groupStatusSchedules = (schedules: UserStatusScheduleRecord[]) => {
  const groups = new Map<string, UserStatusScheduleRecord[]>()
  schedules.forEach((schedule) => {
    const key = scheduleGroupKey(schedule)
    groups.set(key, [...(groups.get(key) ?? []), schedule])
  })
  return [...groups.values()]
}

export const describeStatusPlansBriefly = (
  schedules: UserStatusScheduleRecord[],
  locale = i18n.resolvedLanguage ?? 'en-GB',
): string | null => {
  const groups = groupStatusSchedules(schedules)
  const first = groups[0]?.[0]
  if (!first) return null
  const more = groups.length > 1 ? ` +${groups.length - 1}` : ''
  if (first.kind !== 'weekly') return `${describeSchedule(first, locale)}${more}`
  const days = (groups[0] ?? [])
    .map((schedule) => schedule.dayOfWeek)
    .filter((day): day is number => day !== null)
    .sort((a, b) => (a + 6) % 7 - (b + 6) % 7)
  const labels = dayLabels(locale)
  const dayText = days.join(',') === '1,2,3,4,5'
    ? `${labels[1]?.slice(0, 2)}–${labels[5]?.slice(0, 2)}`
    : days.map((day) => labels[day]?.slice(0, 2) ?? '').join(', ')
  return `${dayText} · ${first.startTime}–${first.endTime}${more}`
}

export const describeSchedule = (schedule: UserStatusScheduleRecord, locale = i18n.resolvedLanguage ?? 'en-GB') => {
  const format = (value: string | null | undefined) => value ? new Date(value).toLocaleString(locale) : ''
  if (schedule.kind === 'date_range') {
    return `${format(schedule.startsAt)} ${i18n.t('statuses.dateRangeBetween', { ns: 'settings' })} ${format(schedule.endsAt)}`
  }
  return i18n.t('statuses.weeklyScheduleDescription', {
    ns: 'settings',
    day: dayLabels(locale)[schedule.dayOfWeek ?? 0],
    start: schedule.startTime,
    end: schedule.endTime,
    timezone: schedule.timezone,
  })
}
