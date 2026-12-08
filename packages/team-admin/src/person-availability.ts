import {
  DEFAULT_TIME_ZONE,
  parseTimeOff,
  parseWorkingWeek,
  TIME_OFF_SETTING_KEY,
  timeOffWithin,
  WORKING_HOURS_SETTING_KEY,
  workingHoursIn,
  type ResolvedTimeZone,
  type TimeOffEntry,
  type WorkingHours,
} from '@nessie/schemas'

import { readPersonalSettingRows, type SettingReader } from './personal-setting-rows.js'
import { readTimeZones } from './person-time-zone.js'

/**
 * When each person works and when they are away: their own personal-level
 * rows and nothing else, like their colour (docs/standards/team-calendar.md →
 * "Working hours and time off"). They wrote both for the team, so both are
 * shown whatever the person shows of their calendar. A row that does not
 * parse is no value: no hours, no time off.
 *
 * The hours are a week of wall-clock times in the person's own time zone,
 * read through the cascade beside them (`readTimeZones`) and joined here by
 * `workingHoursIn`, so every reader gets the week in the zone the person
 * keeps, or the zone an older row still carries when they keep none.
 */
export const readWorkingHours = async (
  db: SettingReader,
  input: { organizationId: string; teamId?: string | null; userIds: readonly string[] },
): Promise<Map<string, WorkingHours>> => {
  const stored = await readPersonalSettingRows(db, {
    organizationId: input.organizationId, userIds: input.userIds, key: WORKING_HOURS_SETTING_KEY,
  })
  const weeks = [...stored].flatMap(([userId, value]) => {
    const week = parseWorkingWeek(value)
    return week ? [[userId, week] as const] : []
  })
  const zones = weeks.length === 0 ? new Map<string, ResolvedTimeZone>() : await readTimeZones(db, {
    organizationId: input.organizationId, teamId: input.teamId ?? null, userIds: weeks.map(([userId]) => userId),
  })
  const none = { timeZone: DEFAULT_TIME_ZONE, setAtScope: null }
  return new Map(weeks.map(([userId, week]) => [userId, workingHoursIn(week, zones.get(userId) ?? none)]))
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
