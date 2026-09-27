import type { UserStatusScheduleRecord } from '../../../lib/api-client'
import i18n from '../../../i18n/i18n'

/** How a status's schedules are read back to the person. */

export const dayLabels = (locale = i18n.resolvedLanguage ?? 'en-GB') =>
  Array.from({ length: 7 }, (_, day) => new Intl.DateTimeFormat(locale, { weekday: 'long' })
    .format(new Date(Date.UTC(2024, 0, 7 + day))))

export const toIsoFromLocal = (value: string) =>
  value ? new Date(value).toISOString() : null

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
