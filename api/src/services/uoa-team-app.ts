import type { Prisma, PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_INTERFACE, parseTeamInterface, type TeamInterface } from '@nessie/schemas'
import { readTeamInterfaces, type UoaTeamReference } from '@nessie/team-admin'

import { TEAM_CREATION_ACTIONS } from './provisioned-team-interface.js'

type Reader = Pick<PrismaClient, 'auditLog' | 'organizationMember' | 'scopedSetting' | 'team'>
  | Prisma.TransactionClient

const key = (team: UoaTeamReference): string => JSON.stringify([team.organizationId, team.teamId])

/**
 * The interface of each UOA team a person's sign-in names, for keeping the
 * two apps apart (docs/standards/team-hosts.md, "Two apps, one sign-in"): the
 * interface of the local team that mirrors it, and, for a team with no mirror
 * yet, the interface it will be born with, which only exists for a team this
 * person created themselves (their own creation record, as
 * `readProvisionedTeamInterface` reads it). Anything else is work.
 *
 * The creation record matters in one window: a family the person has just
 * made is a UOA team with no local team until they first enter it. Read as
 * work, it would sit in the work app's lists and refuse its own creator's
 * switch in the family app.
 */
export const readUoaTeamAppInterfaces = async (
  db: Reader,
  teams: readonly UoaTeamReference[],
  userId: string,
): Promise<(team: UoaTeamReference) => TeamInterface> => {
  const interfaces = new Map<string, TeamInterface>()
  if (teams.length === 0) return () => DEFAULT_TEAM_INTERFACE
  const mirrors = await db.team.findMany({
    where: {
      externalTeamId: { in: [...new Set(teams.map((team) => team.teamId))] },
      externalOrgId: { in: [...new Set(teams.map((team) => team.organizationId))] },
    },
    select: { id: true, externalOrgId: true, externalTeamId: true },
  })
  const mirrorInterfaces = await readTeamInterfaces(db, mirrors.map((mirror) => mirror.id))
  for (const mirror of mirrors) {
    if (!mirror.externalOrgId || !mirror.externalTeamId) continue
    interfaces.set(key({ organizationId: mirror.externalOrgId, teamId: mirror.externalTeamId }),
      mirrorInterfaces.get(mirror.id) ?? DEFAULT_TEAM_INTERFACE)
  }
  const unmirrored = teams.filter((team) => !interfaces.has(key(team)))
  if (unmirrored.length > 0) {
    // Filed under an organisation the creator belongs to, as the creation writes it, so the read stays on its index.
    const memberships = await db.organizationMember.findMany({ where: { userId }, select: { organizationId: true } })
    const rows = memberships.length === 0 ? [] : await db.auditLog.findMany({
      where: {
        organizationId: { in: memberships.map((membership) => membership.organizationId) },
        resourceType: { in: ['organization', 'team'] },
        resourceId: { in: [...new Set(unmirrored.map((team) => team.organizationId))] },
        action: { in: TEAM_CREATION_ACTIONS },
        actorId: userId,
        outcome: 'success',
      },
      select: { resourceId: true, metadata: true },
    })
    for (const row of rows) {
      const metadata = row.metadata as Record<string, unknown> | null
      const teamId = typeof metadata?.externalTeamId === 'string' ? metadata.externalTeamId : null
      if (row.resourceId && teamId) {
        interfaces.set(key({ organizationId: row.resourceId, teamId }), parseTeamInterface(metadata?.teamInterface))
      }
    }
  }
  return (team) => interfaces.get(key(team)) ?? DEFAULT_TEAM_INTERFACE
}

/**
 * Which of a person's teams of an app a session of that app enters when it
 * has none there yet (a sign-in the service finished in a team of the other
 * app): the one they were in last in that app, read from the sign-in
 * service's credential of their most recent session there, when it is still
 * one of `candidates`; otherwise a stable choice, by name and then id.
 */
export const pickAppTeam = async <Team extends UoaTeamReference & { label: string; orgName?: string }>(
  db: Pick<PrismaClient, '$queryRaw'>,
  input: { userId: string; app: TeamInterface; candidates: readonly Team[] },
): Promise<Team | null> => {
  if (input.candidates.length === 0) return null
  const recent = await db.$queryRaw<{ organizationId: string; teamId: string }[]>`
    SELECT c."organization_id" AS "organizationId", c."team_id" AS "teamId"
    FROM "uoa_session_credentials" c
    JOIN "refresh_tokens" r ON r."id" = c."last_local_token_id"
    JOIN "auth_sessions" s ON s."id" = r."session_id"
    WHERE c."user_id" = ${input.userId}::uuid AND s."app_interface" = ${input.app}
    ORDER BY c."updated_at" DESC
    LIMIT 10
  `
  for (const used of recent) {
    const match = input.candidates.find((team) => key(team) === key(used))
    if (match) return match
  }
  const name = (team: Team) => `${team.orgName ?? ''}\u0000${team.label}\u0000${key(team)}`
  return [...input.candidates].sort((left, right) => (name(left) < name(right) ? -1 : name(left) > name(right) ? 1 : 0))[0]
    ?? null
}
