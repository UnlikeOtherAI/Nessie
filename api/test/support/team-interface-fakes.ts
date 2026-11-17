/**
 * The Prisma models a host or address decision reads to learn a team's
 * interface (`team-app-address.ts`): `team.findUnique` by UOA team id and
 * `scopedSetting.findMany` for the `team.interface` row. A Prisma fake for a
 * route that answers a host, an address or a handoff needs both; this adds
 * them to an existing fake, keeping its own `team` methods.
 *
 * `families` names the UOA organisations and teams that are families. Every
 * other team reads as `work`, which is what an existing test expects.
 */
type Where = Record<string, unknown> & {
  externalTeamId?: string
  teamId?: { in?: string[] }
  team?: { externalOrgId?: string; externalTeamId?: { in?: string[] } }
}

export const LOCAL_TEAM_PREFIX = 'local-team:'

export const withTeamInterfaces = <T extends object>(
  prisma: T,
  families: { externalOrgIds?: readonly string[]; externalTeamIds?: readonly string[] } = {},
): T => {
  const existing = prisma as Record<string, Record<string, unknown> | undefined>
  const familyTeams = new Set(families.externalTeamIds ?? [])
  const familyOrgs = new Set(families.externalOrgIds ?? [])
  return {
    ...prisma,
    team: {
      ...existing.team,
      findUnique: existing.team?.findUnique ?? (async ({ where }: { where: Where }) =>
        where.externalTeamId ? { id: `${LOCAL_TEAM_PREFIX}${where.externalTeamId}` } : null),
    },
    scopedSetting: {
      ...existing.scopedSetting,
      findMany: async ({ where }: { where: Where }) => {
        if (where.team?.externalOrgId !== undefined) {
          return familyOrgs.has(where.team.externalOrgId) ? [{ value: 'family' }] : []
        }
        return (where.teamId?.in ?? [])
          .filter((id) => familyTeams.has(id.slice(LOCAL_TEAM_PREFIX.length)))
          .map((teamId) => ({ teamId, value: 'family' }))
      },
    },
  } as T
}
