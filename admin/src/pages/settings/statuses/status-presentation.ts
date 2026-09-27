import type { UserStatusScheduleRecord } from '../../../lib/api-client'

/** How a status's schedules are read back to the person. */

export const dayLabels = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

export const toIsoFromLocal = (value: string) =>
  value ? new Date(value).toISOString() : null

export const describeSchedule = (schedule: UserStatusScheduleRecord) => {
  if (schedule.kind === 'date_range') {
    return `${new Date(schedule.startsAt ?? '').toLocaleString()} to ${new Date(
      schedule.endsAt ?? '',
    ).toLocaleString()}`
  }
  const day = dayLabels[schedule.dayOfWeek ?? 0]
  return `${day}, ${schedule.startTime} to ${schedule.endTime} (${schedule.timezone})`
}
