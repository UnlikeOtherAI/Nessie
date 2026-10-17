import type { PrismaClient } from '@prisma/client'
import type { BudgetScopeType } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { isUoaConfigured, readUoaOrganizationNameForSubject, readUoaTeamName } from '@nessie/team-admin'

/**
 * The name of each budget's scope — the organisation's, the team's or the
 * project's — read from the authority that owns it. Bound organization/team
 * labels come from UOA under the current actor; genuine project names remain
 * Nessie data. Product project names are not replaced by their owning team's
 * label.
 *
 * `null` means the scope has no current display label or no current UOA actor
 * context is available. Bound local name columns are never used as fallback.
 */
export const withBudgetScopeNames = async <T extends { scopeType: BudgetScopeType; scopeId: string }>(
  prisma: PrismaClient,
  organizationId: string,
  budgets: readonly T[],
  options: {
    uoaIdentity?: UoaSessionIdentity
    uoaConfigured?: boolean
    readOrganizationName?: typeof readUoaOrganizationNameForSubject
    readTeamName?: typeof readUoaTeamName
  } = {},
): Promise<Array<T & { scopeName: string | null }>> => {
  const idsOf = (scopeType: BudgetScopeType) =>
    budgets.filter((budget) => budget.scopeType === scopeType).map((budget) => budget.scopeId)
  const teamIds = idsOf('team')
  const projectIds = idsOf('project')
  const [organization, teams, projects] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, externalOrgId: true } }),
    teamIds.length === 0
      ? Promise.resolve([])
      : prisma.team.findMany({
        where: { id: { in: teamIds }, project: { organizationId } },
        select: {
          id: true,
          name: true,
          externalOrgId: true,
          externalTeamId: true,
          projectId: true,
          project: { select: { organization: { select: { externalOrgId: true } } } },
        },
      }),
    projectIds.length === 0
      ? Promise.resolve([])
      : prisma.project.findMany({
        where: { deletedAt: null, id: { in: projectIds }, organizationId },
        select: {
          id: true,
          name: true,
          teams: { select: {
            id: true,
            projectId: true,
            externalOrgId: true,
            externalTeamId: true,
            project: { select: { organization: { select: { externalOrgId: true } } } },
          } },
        },
      }),
  ])
  const identity = options.uoaIdentity
  const uoaConfigured = options.uoaConfigured ?? isUoaConfigured()
  const organizationExternalId = organization?.externalOrgId ?? null
  const organizationName = organizationExternalId
    ? identity?.organizationId === organizationExternalId
      ? await (options.readOrganizationName ?? readUoaOrganizationNameForSubject)(organizationExternalId, identity)
      : null
    : uoaConfigured ? null : organization?.name ?? null
  const liveTeamName = async (team: (typeof teams)[number]): Promise<string | null> => {
    const externalOrgId = team.project.organization.externalOrgId
    const hasUoaBinding = Boolean(externalOrgId || team.externalOrgId || team.externalTeamId)
    if (!hasUoaBinding) return uoaConfigured ? null : team.name
    if (
      !identity
      || !externalOrgId
      || identity.organizationId !== externalOrgId
      || team.externalOrgId !== externalOrgId
      || !team.externalTeamId
    ) return null
    return (options.readTeamName ?? readUoaTeamName)(
      { externalOrgId, externalTeamId: team.externalTeamId },
      identity,
    )
  }
  const teamNames = new Map<string, string | null>()
  for (const team of teams) teamNames.set(team.id, await liveTeamName(team))
  const projectNames = new Map<string, string | null>()
  for (const project of projects) {
    const team = project.teams.find((candidate) => candidate.projectId === project.id)
    const hasUoaBinding = Boolean(
      team?.project.organization.externalOrgId || team?.externalOrgId || team?.externalTeamId,
    )
    const name = project.name !== null
      ? project.name
      : team && hasUoaBinding
        ? await liveTeamName({ ...team, id: project.id, name: null })
        : null
    projectNames.set(project.id, name)
  }
  return budgets.map((budget) => ({
    ...budget,
    scopeName:
      budget.scopeType === 'organization'
        ? budget.scopeId === organizationId ? organizationName : null
        : budget.scopeType === 'team'
          ? teamNames.get(budget.scopeId) ?? null
          : projectNames.get(budget.scopeId) ?? null,
  }))
}
