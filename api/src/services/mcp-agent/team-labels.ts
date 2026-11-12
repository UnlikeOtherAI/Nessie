import type { PrismaClient } from '@prisma/client'
import { lookupUoaPublicTeams, UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM } from '../uoa-public-team-lookup.js'

/** Request-scoped directory read. Bound team names never come from the local row. */
export const agentTeamLabels = async (
  prisma: PrismaClient,
  ids: readonly string[],
  lookup = lookupUoaPublicTeams,
): Promise<Map<string, string>> => {
  const teams = await prisma.team.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, name: true, externalOrgId: true, externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  const externalIds = [...new Set(teams.flatMap(team => team.externalTeamId ? [team.externalTeamId] : []))]
  const directory = new Map<string, { orgId: string; teamName: string }>()
  for (let offset = 0; offset < externalIds.length; offset += UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM) {
    const page = await lookup(externalIds.slice(offset, offset + UOA_PUBLIC_TEAM_LOOKUP_MAXIMUM))
    for (const [id, team] of page) directory.set(id, team)
  }
  const names = new Map<string, string>()
  for (const team of teams) {
    const organizationId = team.project.organization.externalOrgId
    if (organizationId || team.externalOrgId || team.externalTeamId) {
      const external = team.externalTeamId ? directory.get(team.externalTeamId) : null
      if (organizationId && external?.orgId === organizationId
        && (!team.externalOrgId || team.externalOrgId === organizationId)) names.set(team.id, external.teamName)
    } else if (team.name) names.set(team.id, team.name)
  }
  return names
}
