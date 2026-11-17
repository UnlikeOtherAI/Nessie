import type { Prisma, PrismaClient } from '@prisma/client'
import {
  DEFAULT_TEAM_INTERFACE,
  parseTeamInterface,
  TEAM_INTERFACE_SETTING_KEY,
  TeamInterfaceSchema,
  type TeamInterface,
} from '@nessie/schemas'

/**
 * A team's interface, `work` or `family`: the one read and the one write.
 *
 * Stored as a team-scope `ScopedSetting` row under `team.interface`. It is
 * Nessie's own extension data about a UOA team, so it needs no column on the
 * mirrored `Team` row and no migration. The key is team-only and fixed: the
 * generic settings route and `writeScopedSetting` both refuse it, so no
 * organisation or personal row can exist and the team's row is the whole
 * cascade's answer. No row means `work`.
 *
 * Server code that behaves differently for a family reads it here and nowhere
 * else, and only for the uses the build contract allows
 * (docs/plans/2026-11-17-family-teams/build.md, "How family is represented").
 */

type TeamInterfaceReader = Pick<PrismaClient, 'scopedSetting'> | Prisma.TransactionClient
type TeamInterfaceWriter = Pick<PrismaClient, 'team' | '$executeRaw'> | Prisma.TransactionClient

/** The interface of each team asked for; a team with nothing stored is `work`. */
export const readTeamInterfaces = async (
  db: TeamInterfaceReader,
  teamIds: readonly string[],
): Promise<Map<string, TeamInterface>> => {
  const unique = [...new Set(teamIds)]
  const interfaces = new Map<string, TeamInterface>(unique.map((teamId) => [teamId, DEFAULT_TEAM_INTERFACE]))
  if (unique.length === 0) return interfaces
  const rows = await db.scopedSetting.findMany({
    where: { key: TEAM_INTERFACE_SETTING_KEY, scope: 'team', teamId: { in: unique } },
    select: { teamId: true, value: true },
  })
  for (const row of rows) {
    if (row.teamId) interfaces.set(row.teamId, parseTeamInterface(row.value))
  }
  return interfaces
}

/** The interface of one team; the same read as `readTeamInterfaces`. */
export const readTeamInterface = async (db: TeamInterfaceReader, teamId: string): Promise<TeamInterface> =>
  (await readTeamInterfaces(db, [teamId])).get(teamId) ?? DEFAULT_TEAM_INTERFACE

export type UoaTeamReference = { organizationId: string; teamId: string }

/**
 * The same fact for teams named by their UOA ids, as a UOA session's team
 * directory names them: the interface of the local team mirroring each one,
 * matched on both ids, and `work` for a UOA team with no local mirror yet.
 * Reads only the setting and the mirror's UOA ids, never local identity rows.
 */
export const readUoaTeamInterfaces = async (
  db: TeamInterfaceReader,
  teams: readonly UoaTeamReference[],
): Promise<(team: UoaTeamReference) => TeamInterface> => {
  const key = (team: UoaTeamReference): string => JSON.stringify([team.organizationId, team.teamId])
  const interfaces = new Map<string, TeamInterface>()
  if (teams.length > 0) {
    const rows = await db.scopedSetting.findMany({
      where: {
        key: TEAM_INTERFACE_SETTING_KEY,
        scope: 'team',
        team: { externalTeamId: { in: [...new Set(teams.map((team) => team.teamId))] } },
      },
      select: { value: true, team: { select: { externalOrgId: true, externalTeamId: true } } },
    })
    for (const row of rows) {
      const { externalOrgId, externalTeamId } = row.team ?? {}
      if (externalOrgId && externalTeamId) {
        interfaces.set(key({ organizationId: externalOrgId, teamId: externalTeamId }), parseTeamInterface(row.value))
      }
    }
  }
  return (team) => interfaces.get(key(team)) ?? DEFAULT_TEAM_INTERFACE
}

/**
 * The interface of a UOA organisation, named by its UOA id: `family` when a
 * local team mirroring one of its teams is a family, `work` otherwise. A
 * family is an organisation with exactly one team, so this is that team's
 * interface; it exists for the host routes, which learn an organisation from
 * its address before they know any team (a family has no tenant host).
 */
export const readUoaOrganisationInterface = async (
  db: TeamInterfaceReader,
  externalOrgId: string,
): Promise<TeamInterface> => {
  const rows = await db.scopedSetting.findMany({
    where: { key: TEAM_INTERFACE_SETTING_KEY, scope: 'team', team: { externalOrgId } },
    select: { value: true },
  })
  return rows.some((row) => parseTeamInterface(row.value) === 'family') ? 'family' : DEFAULT_TEAM_INTERFACE
}

export class TeamInterfaceTeamNotFoundError extends Error {
  readonly code = 'TEAM_NOT_FOUND'
  constructor(teamId: string) {
    super(`Team ${teamId} does not exist.`)
    this.name = 'TeamInterfaceTeamNotFoundError'
  }
}

export type WriteTeamInterfaceInput = {
  teamId: string
  interface: TeamInterface
  /** Who created the team; recorded on the row like any setting write. */
  updatedByUserId: string
}

/**
 * Stores a team's interface. Called when the team is created (pass the
 * creation's transaction client) and by tests and the local development
 * helper; there is deliberately no route that changes an existing team's
 * interface. One statement, so two writers cannot race into a unique
 * violation on the team-scope index.
 */
export const writeTeamInterface = async (
  db: TeamInterfaceWriter,
  input: WriteTeamInterfaceInput,
): Promise<TeamInterface> => {
  const value = TeamInterfaceSchema.parse(input.interface)
  // Teams carry no organisation of their own; tenancy runs through their
  // project, and every scoped-setting row names its organisation.
  const team = await db.team.findUnique({
    where: { id: input.teamId },
    select: { project: { select: { organizationId: true } } },
  })
  if (!team) throw new TeamInterfaceTeamNotFoundError(input.teamId)
  await db.$executeRaw`
    INSERT INTO "scoped_settings" (
      "id", "organization_id", "scope", "team_id", "user_id", "key", "value",
      "locked", "updated_by_user_id", "created_at", "updated_at"
    ) VALUES (
      gen_random_uuid(), ${team.project.organizationId}::uuid, 'team'::"SettingScope",
      ${input.teamId}::uuid, NULL, ${TEAM_INTERFACE_SETTING_KEY}, ${JSON.stringify(value)}::jsonb,
      false, ${input.updatedByUserId}::uuid, NOW(), NOW()
    )
    ON CONFLICT ("team_id", "key") WHERE "scope" = 'team'::"SettingScope"
    DO UPDATE SET "value" = EXCLUDED."value",
      "updated_by_user_id" = EXCLUDED."updated_by_user_id",
      "updated_at" = NOW()
  `
  return value
}
