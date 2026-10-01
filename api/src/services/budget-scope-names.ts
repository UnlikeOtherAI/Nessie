import type { PrismaClient } from '@prisma/client'
import { freshTeamAuthority, readCurrentTeamDescriptor, type BudgetScopeType } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'

/**
 * The name of each budget's scope — the organisation's, the team's or the
 * project's — read on the server, where every one of them is visible to the
 * owner reading budgets. The admin used to match ids against its own project
 * and team lists, which show what the viewer may open, so a budget on a
 * project the owner is not a member of read as "Project".
 *
 * `null` means the scope no longer exists in this organisation.
 */
export const withBudgetScopeNames = async <T extends { scopeType: BudgetScopeType; scopeId: string }>(
  prisma: PrismaClient,
  organizationId: string,
  budgets: readonly T[],
): Promise<Array<T & { scopeName: string | null }>> => {
  const idsOf = (scopeType: BudgetScopeType) =>
    budgets.filter((budget) => budget.scopeType === scopeType).map((budget) => budget.scopeId)
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== organizationId) throw new TeamScopeError()
  const team = await readCurrentTeamDescriptor()
  const projectIds = idsOf('project')
  const projects = projectIds.length === 0 ? [] : await prisma.project.findMany({
    where: { deletedAt: null, id: { in: projectIds }, organizationId, teamId: original.scope.teamId },
    select: { id: true, name: true },
  })
  const projectNames = new Map(projects.map((project) => [project.id, project.name]))
  await freshTeamAuthority()
  return budgets.map((budget) => ({
    ...budget,
    scopeName:
      budget.scopeType === 'organization'
        ? null
        : budget.scopeType === 'team'
          ? budget.scopeId === team.id ? team.name : null
          : projectNames.get(budget.scopeId) ?? null,
  }))
}
