import type { PrismaClient } from '@prisma/client'
import { parseProjectId, parseTeamId, type TeamDirectoryRecord, type UoaSessionIdentity } from '@nessie/schemas'
import { organizationTeamsWhere } from './organization-teams.js'
import { readUoaOrganizationRoleContext } from './uoa-role-capabilities.js'
import { readUoaOrganizationTeam } from './uoa-org-team-read.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { withUoaRosterSubjectAssertion, UoaRosterUnavailableError, type UoaRosterDeps } from './uoa-org-roster.js'

/**
 * The teams `GET /api/teams` returns: every non-system team in the caller's
 * organisation, optionally narrowed to one project. Teams are organisation
 * structure (UOA's, and the switcher lists them), but their projects are team
 * content: only the selected team's row carries its project ids, and every
 * other team's list is empty. A caller narrowing this to projects they can
 * read — as `project_list` does — is strictly narrower.
 */
export const listTeamsForOrganization = async (
  prisma: PrismaClient,
  input: { organizationId: string; projectIds?: string[]; selectedTeamId: string; viewerUserId?: string;
    uoaIdentity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<(TeamDirectoryRecord & { memberCount: number | null })[]> => {
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return []
  const live = organization.externalOrgId ? await readUoaOrganizationRoleContext(
    organization.externalOrgId, input.uoaIdentity, deps) : null
  const teams = await prisma.team.findMany({
    where: { ...organizationTeamsWhere(input.organizationId),
      ...(live ? { externalTeamId: { in: live.teamIds ?? [] } } : {}) },
    include: {
      members: { where: live ? { id: { in: [] } } : {}, select: { userId: true } },
      projects: { where: { deletedAt: null }, select: { id: true } },
    },
    orderBy: { createdAt: 'asc' },
  })
  const result: (TeamDirectoryRecord & { memberCount: number | null })[] = []
  for (const team of teams) {
    const projectIds = team.id === input.selectedTeamId
      ? [...new Set([team.projectId, ...team.projects.map((project) => project.id)])]
      : []
    if (input.projectIds && !projectIds.some((projectId) => input.projectIds!.includes(projectId))) continue
    let name = team.name
    let memberCount: number | null = team.members.length
    if (organization.externalOrgId) {
      if (!team.externalTeamId) throw new UoaRosterUnavailableError('The team binding is incomplete.')
      const target = { externalOrgId: organization.externalOrgId, externalTeamId: team.externalTeamId }
      const proof = await withUoaRosterSubjectAssertion(target, input.uoaIdentity, deps)
      name = (await readUoaOrganizationTeam(target, proof)).name
      if (team.id === input.selectedTeamId) {
        const roster = await listTeamMembers(target, { status: 'ACTIVE', limit: 1 }, proof)
        if (roster.meta.total === undefined) throw new UoaRosterUnavailableError('The roster count is unavailable.')
        memberCount = roster.meta.total
      } else memberCount = null
    }
    if (!name) throw new UoaRosterUnavailableError('The team name is unavailable.')
    result.push({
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
    projectId: parseProjectId(team.projectId),
    projectIds: projectIds.map(parseProjectId),
    })
  }
  return result
}

