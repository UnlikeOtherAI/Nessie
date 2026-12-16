import type { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_INTERFACE, type TeamInterface } from '@nessie/schemas'
import { readTeamInterface, readUoaOrganisationInterface } from '@nessie/team-admin'

import { interfaceAppUrl } from '../lib/family-origin.js'
import { tenantTeamPathUrl } from './tenant-host-address.js'
import { resolveUoaTeamAddress, type UoaRosterDeps } from './uoa-org-roster.js'

/**
 * Where a team's app lives for a browser, and which organisations have a
 * tenant host at all (docs/standards/team-hosts.md, "A family has no address
 * of its own").
 *
 * A family has no `<organisation>.<base>` address: its generated organisation
 * label is never resolved, never given a certificate and never offered. Every
 * family lives at the family address (`NESSIE_FAMILY_ORIGIN` + `/app`); every
 * other team at its path address, as before. These are the "no tenant host,
 * lands on the family address" uses the build contract allows the team
 * interface for, and the host routes, the handoffs and the landing read them
 * here rather than branching on the interface themselves.
 */

type Db = Pick<PrismaClient, 'scopedSetting' | 'team'>

/** The interface of the local team mirroring a UOA team; `work` when there is none yet. */
export const readUoaTeamInterface = async (db: Db, externalTeamId: string): Promise<TeamInterface> => {
  const team = await db.team.findUnique({ where: { externalTeamId }, select: { id: true } })
  return team ? readTeamInterface(db, team.id) : DEFAULT_TEAM_INTERFACE
}

/** Whether an organisation's own address may be served: never a family's. */
export const organisationHasTenantHost = async (db: Db, externalOrgId: string): Promise<boolean> =>
  (await readUoaOrganisationInterface(db, externalOrgId)) === DEFAULT_TEAM_INTERFACE

/** Whether a team's own address may be served: never a family's. */
export const teamHasTenantHost = async (db: Db, externalTeamId: string): Promise<boolean> =>
  (await readUoaTeamInterface(db, externalTeamId)) === DEFAULT_TEAM_INTERFACE

/**
 * The address a team's app is opened at: the family address for a family,
 * the team's path address (`<org>.<base>/<team>`) otherwise, or null when it
 * has none. Throws `UoaRosterUnavailableError` when UOA cannot answer for a
 * work team; a family's answer needs no UOA call.
 */
export const resolveTeamAppUrl = async (
  deps: { prisma: Db; teamHostBaseDomain: string | undefined; rosterDeps?: UoaRosterDeps },
  externalTeamId: string,
  workOriginWithoutHost?: () => string | null,
): Promise<string | null> => {
  const teamInterface = await readUoaTeamInterface(deps.prisma, externalTeamId)
  if (teamInterface !== DEFAULT_TEAM_INTERFACE) return interfaceAppUrl(teamInterface)
  if (!deps.teamHostBaseDomain) return workOriginWithoutHost?.() ?? null
  const address = await resolveUoaTeamAddress({ teamId: externalTeamId }, deps.rosterDeps)
  return address
    ? tenantTeamPathUrl({ baseDomain: deps.teamHostBaseDomain, orgSlug: address.orgSlug, teamSlug: address.teamSlug })
    : null
}

/**
 * The family address of a family's team, or null for a team that is opened
 * at its tenant address. For readers that compute the tenant address
 * themselves (the landing's tiles and entries).
 */
export const interfaceAppUrlOfTeam = async (db: Db, externalTeamId: string): Promise<string | null> => {
  const teamInterface = await readUoaTeamInterface(db, externalTeamId)
  return teamInterface === DEFAULT_TEAM_INTERFACE ? null : interfaceAppUrl(teamInterface)
}
