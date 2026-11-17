import type { Prisma, PrismaClient } from '@prisma/client'
import {
  CALENDAR_VISIBILITY_SETTING_KEY,
  parseCalendarVisibility,
  type CalendarVisibility,
} from '@nessie/schemas'

type SettingReader = Pick<PrismaClient, 'scopedSetting'> | Prisma.TransactionClient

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
  const userIds = [...new Set(input.userIds)]
  const rows = userIds.length === 0 ? [] : await db.scopedSetting.findMany({
    where: {
      organizationId: input.organizationId,
      key: CALENDAR_VISIBILITY_SETTING_KEY,
      scope: 'user',
      userId: { in: userIds },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { userId: true, value: true },
  })
  const stored = new Map<string, Prisma.JsonValue | null>()
  for (const row of rows) {
    if (row.userId && !stored.has(row.userId)) stored.set(row.userId, row.value)
  }
  return new Map(userIds.map((userId) => [
    userId,
    // A row whose value was cleared reads as no choice made: the default.
    parseCalendarVisibility(stored.get(userId), stored.has(userId) && stored.get(userId) !== null),
  ]))
}
