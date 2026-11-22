import {
  parseTimeOff,
  parseWorkingHours,
  TIME_OFF_SETTING_KEY,
  timeOffWithin,
  WORKING_HOURS_SETTING_KEY,
  type TimeOffEntry,
  type WorkingHours,
} from '@nessie/schemas'

import { readPersonalSettingRows, type SettingReader } from './personal-setting-rows.js'

/**
 * When each person works and when they are away: their own personal-level
 * rows and nothing else, like their colour (docs/standards/team-calendar.md →
 * "Working hours and time off"). They wrote both for the team, so both are
 * shown whatever the person shows of their calendar. A row that does not
 * parse is no value: no hours, no time off.
 */
export const readWorkingHours = async (
  db: SettingReader,
  input: { organizationId: string; userIds: readonly string[] },
): Promise<Map<string, WorkingHours>> => {
  const stored = await readPersonalSettingRows(db, { ...input, key: WORKING_HOURS_SETTING_KEY })
  const hours = new Map<string, WorkingHours>()
  for (const [userId, value] of stored) {
    const parsed = parseWorkingHours(value)
    if (parsed) hours.set(userId, parsed)
  }
  return hours
}

/** Each person's time off that touches `[from, to)`, earliest first. */
export const readTimeOff = async (
  db: SettingReader,
  input: { organizationId: string; userIds: readonly string[]; from: Date; to: Date },
): Promise<Map<string, TimeOffEntry[]>> => {
  const stored = await readPersonalSettingRows(db, {
    organizationId: input.organizationId, userIds: input.userIds, key: TIME_OFF_SETTING_KEY,
  })
  const timeOff = new Map<string, TimeOffEntry[]>()
  for (const [userId, value] of stored) {
    const entries = timeOffWithin(parseTimeOff(value), input.from, input.to)
    if (entries.length > 0) timeOff.set(userId, entries)
  }
  return timeOff
}
