import type { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type SelectableTeam, type UoaSessionIdentity } from '@nessie/schemas'
import {
  readUoaOrganizationTeam, withUoaOrgRosterSubjectAssertion,
  UoaRosterIdentityError, UoaRosterUnavailableError, type UoaRosterDeps,
} from '@nessie/team-admin'

/** Team doorways are a directory, not a cross-team project read. */
export const loadSelectableTeams = async (
  prisma: PrismaClient,
  input: { organizationId: string; userId: string; identity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<SelectableTeam[]> => {
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return []
  if (!organization.externalOrgId) {
    const teams = await prisma.team.findMany({
      where: { systemManaged: false,
        project: { organization: { externalOrgId: null, members: {
          some: { userId: input.userId, deactivatedAt: null },
        } } },
        OR: [{ members: { some: { userId: input.userId } } }, { organizationWide: true }],
      },
      select: { id: true, name: true, organizationWide: true,
        project: { select: { organization: { select: { id: true, name: true } } } } },
    })
    return teams.map((team) => ({ organizationId: parseOrganizationId(team.project.organization.id),
      organizationName: team.project.organization.name, teamId: parseTeamId(team.id), teamName: team.name,
      ...(team.organizationWide ? { organizationWide: true } : {}) }))
  }
  if (input.identity?.organizationId !== organization.externalOrgId) {
    throw new UoaRosterIdentityError('A current UnlikeOtherAI identity is required for the team directory.')
  }
  const teams = await prisma.team.findMany({
    where: { organizationWide: true, systemManaged: false, project: { organizationId: input.organizationId } },
    select: { id: true, externalTeamId: true, organizationWide: true },
  })
  // Ordinary SSO memberships/names remain in the canonical uoaTeams directory.
  // Only Nessie's organization-wide audience flags need a supplemental doorway.
  const organizationWideTeams = teams.filter((team) => team.organizationWide)
  if (organizationWideTeams.length === 0) return []
  const subjectDeps = withUoaOrgRosterSubjectAssertion(organization.externalOrgId, input.identity, deps)
  return Promise.all(organizationWideTeams.map(async (team) => {
    if (!team.externalTeamId) throw new UoaRosterUnavailableError('The team has no UnlikeOtherAI binding.')
    const header = await readUoaOrganizationTeam({ externalOrgId: organization.externalOrgId!,
      externalTeamId: team.externalTeamId }, subjectDeps)
    return { organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(team.id),
      teamName: header.name, organizationWide: true }
  }))
}
