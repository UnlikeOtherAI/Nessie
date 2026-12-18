import type { PrismaClient } from '@prisma/client'
import { parseProjectId, parseTeamId, type TeamDirectoryRecord, type UoaSessionIdentity } from '@nessie/schemas'
import { organizationTeamsWhere } from './organization-teams.js'
import { readUoaOrganizationRoleContext } from './uoa-role-capabilities.js'
import { readUoaOrganizationTeam } from './uoa-org-team-read.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { withUoaRosterSubjectAssertion, UoaRosterUnavailableError, type UoaRosterDeps } from './uoa-org-roster.js'

const TEAM_READ_CONCURRENCY = 4

/**
 * The teams `GET /api/v1/identity/teams` returns: every non-system team in the caller's
 * organisation, optionally narrowed to one project. Teams are organisation
 * structure (UOA's, and the switcher lists them), but their projects are team
 * content: only the selected team's row carries its project ids, and every
 * other team's list is empty. A caller narrowing this to projects they can
 * read — as `project_list` does — is strictly narrower.
 *
 * Which teams are listed comes from UOA's live `teams`; their names come from
 * the same `/org/me` answer's directory rows, read through the request's
 * shared scope when the caller passes one. `memberCount` is null unless
 * `memberCounts` asks for it, because the selected bound team's count is a
 * roster read only Admin › Teams shows.
 */
export const listTeamsForOrganization = async (
  prisma: PrismaClient,
  input: { organizationId: string; projectIds?: string[]; selectedTeamId: string; viewerUserId?: string;
    uoaIdentity?: UoaSessionIdentity; memberCounts?: boolean },
  deps: UoaRosterDeps = {},
): Promise<Omit<TeamDirectoryRecord, 'callProviderAvailability'>[]> => {
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return []
  const live = organization.externalOrgId ? await readUoaOrganizationRoleContext(
    organization.externalOrgId, input.uoaIdentity, deps) : null
  const guestTeamId = live?.guest ? input.uoaIdentity?.teamId : undefined
  const externalTeamIds = [...live?.teamIds ?? [], ...(guestTeamId ? [guestTeamId] : [])]
  const teams = await prisma.team.findMany({
    where: { ...organizationTeamsWhere(input.organizationId),
      ...(live ? { externalTeamId: { in: externalTeamIds } } : {}) },
    include: {
      members: { where: live ? { id: { in: [] } } : {}, select: { userId: true } },
      projects: { where: { deletedAt: null, ...(guestTeamId && {
        channelRoot: false, members: { some: { userId: input.viewerUserId ?? { in: [] } } },
      }) }, select: { id: true } },
    },
    orderBy: { createdAt: 'asc' },
  })
  type DirectoryRecord = Omit<TeamDirectoryRecord, 'callProviderAvailability'>
  const describe = async (team: (typeof teams)[number]): Promise<DirectoryRecord | null> => {
    const guest = guestTeamId !== undefined && team.externalTeamId === guestTeamId
    const projectIds = team.id === input.selectedTeamId
      ? [...new Set([...(guest ? [] : [team.projectId]), ...team.projects.map((project) => project.id)])]
      : []
    const defaultProjectId = guest ? projectIds[0] : team.projectId
    if (!defaultProjectId) return null
    if (input.projectIds && !projectIds.some((projectId) => input.projectIds!.includes(projectId))) return null
    let name = team.name
    let memberCount: number | null = input.memberCounts ? team.members.length : null
    if (organization.externalOrgId) {
      if (!team.externalTeamId) throw new UoaRosterUnavailableError('The team binding is incomplete.')
      const target = { externalOrgId: organization.externalOrgId, externalTeamId: team.externalTeamId }
      // The `/org/me` answer that listed the team usually names it too; only a
      // team it does not name, or the selected team's count, costs a read.
      const listedName = live?.teamNames[team.externalTeamId]
      const countRoster = !guest && input.memberCounts === true && team.id === input.selectedTeamId
      const proof = listedName && !countRoster
        ? null : await withUoaRosterSubjectAssertion(target, input.uoaIdentity, deps)
      // The name and the selected team's count are independent reads; neither waits for the other.
      const [liveTeam, roster] = await Promise.all([
        proof && !listedName ? readUoaOrganizationTeam(target, proof) : null,
        proof && countRoster ? listTeamMembers(target, { status: 'ACTIVE', limit: 1 }, proof) : null,
      ])
      name = listedName ?? liveTeam?.name ?? null
      if (roster && roster.meta.total === undefined) {
        throw new UoaRosterUnavailableError('The roster count is unavailable.')
      }
      memberCount = roster ? roster.meta.total ?? null : null
    }
    if (!name) throw new UoaRosterUnavailableError('The team name is unavailable.')
    return {
      callProvider: team.callProvider as TeamDirectoryRecord['callProvider'],
      createdAt: team.createdAt.toISOString(),
      // UOA holds a bound team's name, so a rename here is relayed to UOA
      // rather than written locally; a surface uses this to say so. The external
      // id itself is never exposed — a surface needs the fact, not the identifier.
      externallyManaged: team.externalTeamId !== null,
      id: parseTeamId(team.id),
      memberCount,
      // Everyone in the organisation is in it; a surface says so instead of
      // listing them.
      organizationWide: organization.externalOrgId ? false : team.organizationWide,
      ...(input.viewerUserId
        ? { viewerIsMember: live ? true : team.members.some((member) => member.userId === input.viewerUserId) }
        : {}),
      name,
      projectId: parseProjectId(defaultProjectId),
      projectIds: projectIds.map(parseProjectId),
    }
  }

  // A few teams' provider reads at a time, in the teams' own order: one at a
  // time was a wait the reader saw on every page, all at once a burst the
  // provider rate-limits (the same bound the People teams column uses).
  const result: DirectoryRecord[] = []
  for (let start = 0; start < teams.length; start += TEAM_READ_CONCURRENCY) {
    const records = await Promise.all(teams.slice(start, start + TEAM_READ_CONCURRENCY).map(describe))
    for (const record of records) if (record) result.push(record)
  }
  return result
}

