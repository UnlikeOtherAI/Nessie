import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDescriptor, readCurrentTeamDirectory } from '@nessie/runtime'
import { resolvePageLimit, type LocalPerson, type PaginationDirection, type PaginationMeta,
  type PeopleStatus } from '@nessie/schemas'

export type LocalRosterPageQuery = { cursor?: string; direction?: PaginationDirection;
  limit?: number; status: PeopleStatus }
type LocalRosterPage = { items: LocalPerson[]; meta: PaginationMeta }
export type OrganizationTeam = { externalOrgId: string | null; externalTeamId: string | null; id: string; name: string }

/** The only local structure a serving Team admission can describe is that original Team. */
export const findOrganizationTeam = async (
  _prisma: PrismaClient, organizationId: string, teamId: string,
): Promise<OrganizationTeam | null> => {
  const current = await freshTeamAuthority()
  if (current.scope.organizationId !== organizationId || current.scope.teamId !== teamId) return null
  const team = await readCurrentTeamDescriptor()
  await freshTeamAuthority()
  return team
}

export const listBoundOrganizationTeams = async (
  prisma: PrismaClient, organizationId: string,
): Promise<Array<{ externalTeamId: string; id: string; name: string }>> => {
  const current = await freshTeamAuthority()
  const team = await findOrganizationTeam(prisma, organizationId, current.scope.teamId)
  return team?.externalTeamId ? [{ id: team.id, name: team.name, externalTeamId: team.externalTeamId }] : []
}

export const listLocalTeamPeople = async (
  prisma: PrismaClient, organizationId: string, teamId: string, query: LocalRosterPageQuery,
): Promise<LocalRosterPage> => {
  const current = await freshTeamAuthority()
  if (current.uoaIdentity || current.scope.organizationId !== organizationId || current.scope.teamId !== teamId
    || query.status !== 'ACTIVE') throw new TeamScopeError('The original local Team roster is required.')
  const team = await findOrganizationTeam(prisma, organizationId, teamId)
  if (!team) throw new TeamScopeError()
  const people = await readCurrentTeamDirectory()
  await freshTeamAuthority()
  const rows = people.map((person): LocalPerson => {
    if (!person.email || !person.organizationRole || !person.teamRole) throw new TeamScopeError()
    return { userId: person.userId, displayName: person.displayName, email: person.email,
      orgRole: person.organizationRole, teamRole: person.teamRole, status: 'ACTIVE',
      teams: [{ id: team.id, name: team.name, role: person.teamRole }] }
  }).sort((a, b) => a.userId.localeCompare(b.userId))
  const cursor = query.cursor?.startsWith('person:') ? query.cursor.slice(7) : undefined
  const limit = resolvePageLimit(query.limit), backwards = query.direction === 'backward'
  const candidates = cursor ? rows.filter((row) => backwards ? row.userId < cursor : row.userId > cursor) : rows
  const items = backwards ? candidates.slice(-limit) : candidates.slice(0, limit)
  const first = items.at(0), last = items.at(-1)
  return { items, meta: { total: rows.length, hasMore: Boolean(last && rows.some((row) => row.userId > last.userId)),
    nextCursor: last && rows.some((row) => row.userId > last.userId) ? `person:${last.userId}` : null,
    prevCursor: first && rows.some((row) => row.userId < first.userId) ? `person:${first.userId}` : null } }
}

export const listLocalOrganizationPeople = async (
  prisma: PrismaClient, organizationId: string, query: LocalRosterPageQuery,
): Promise<LocalRosterPage> => listLocalTeamPeople(prisma, organizationId,
  (await freshTeamAuthority()).scope.teamId, query)

export const isLocalTeamMember = async (
  _prisma: PrismaClient, teamId: string, userId: string,
): Promise<boolean> => {
  const current = await freshTeamAuthority()
  return !current.uoaIdentity && current.scope.teamId === teamId && current.scope.principalId === userId
}
