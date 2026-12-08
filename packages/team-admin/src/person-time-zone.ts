import { resolveFromRows, type SettingScope } from '@nessie/runtime'
import {
  parseTimeZoneSetting,
  TIME_ZONE_SETTING_KEY,
  timeZoneInForce,
  type ResolvedTimeZone,
} from '@nessie/schemas'

import type { SettingReader } from './personal-setting-rows.js'

/**
 * The zone people keep time in (docs/standards/person-settings.md → "Time
 * zone"): each person's own row, else the team's default, else the
 * organisation's, else UTC — the one settings cascade (`resolveFromRows`),
 * read in one query for everybody asked about. A row that does not parse is
 * no value, so the level above it answers.
 */
const readTimeZoneLevels = async (
  db: SettingReader,
  input: { organizationId: string; teamId?: string | null; userIds: readonly string[] },
): Promise<(userId: string | null) => ResolvedTimeZone> => {
  const userIds = [...new Set(input.userIds)]
  const rows = await db.scopedSetting.findMany({
    where: {
      organizationId: input.organizationId,
      key: TIME_ZONE_SETTING_KEY,
      OR: [
        { scope: 'organization' },
        ...(input.teamId ? [{ scope: 'team' as const, teamId: input.teamId }] : []),
        ...(userIds.length > 0 ? [{ scope: 'user' as const, userId: { in: userIds } }] : []),
      ],
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    select: { scope: true, userId: true, value: true, locked: true, updatedAt: true },
  })
  const usable = rows.filter((row) => parseTimeZoneSetting(row.value) !== null)
    .map((row) => ({ ...row, scope: row.scope as SettingScope }))
  const shared = usable.filter((row) => row.scope !== 'user')
  return (userId) => timeZoneInForce(resolveFromRows(TIME_ZONE_SETTING_KEY, userId
    ? [...shared, ...usable.filter((row) => row.scope === 'user' && row.userId === userId)]
    : shared))
}

/** Each person's zone, by user id; everybody asked about has an answer. */
export const readTimeZones = async (
  db: SettingReader,
  input: { organizationId: string; teamId?: string | null; userIds: readonly string[] },
): Promise<Map<string, ResolvedTimeZone>> => {
  const zoneOf = await readTimeZoneLevels(db, input)
  return new Map([...new Set(input.userIds)].map((userId) => [userId, zoneOf(userId)]))
}

/**
 * One person's zone, or with no person the zone the team (else the
 * organisation) keeps for work nobody is in, such as a scheduled run.
 */
export const readTimeZone = async (
  db: SettingReader,
  input: { organizationId: string; teamId?: string | null; userId?: string | null },
): Promise<ResolvedTimeZone> => {
  const zoneOf = await readTimeZoneLevels(db, { ...input, userIds: input.userId ? [input.userId] : [] })
  return zoneOf(input.userId ?? null)
}
