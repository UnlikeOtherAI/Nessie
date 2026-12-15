import {
  CALENDAR_VISIBILITY_SETTING_KEY,
  parseCalendarVisibility,
  type CalendarVisibility,
} from '@nessie/schemas'

import { readPersonalSettingRows, type SettingReader } from './personal-setting-rows.js'

/**
 * What each person shows the people in their team of their calendar: their own
 * personal-level choice and nothing else. Organisation and team rows are never
 * read, so no administrator can widen it (the writers refuse them as well). No
 * row is the default, only busy; a row that does not parse shows nothing.
 * See docs/standards/team-calendar.md.
 */
export const readCalendarVisibilities = async (
  db: SettingReader,
  input: { organizationId: string; userIds: readonly string[] },
): Promise<Map<string, CalendarVisibility>> => {
  const stored = await readPersonalSettingRows(db, { ...input, key: CALENDAR_VISIBILITY_SETTING_KEY })
  return new Map([...new Set(input.userIds)].map((userId) => [
    userId,
    // A row whose value was cleared reads as no choice made: the default.
    parseCalendarVisibility(stored.get(userId), stored.has(userId) && stored.get(userId) !== null),
  ]))
}
