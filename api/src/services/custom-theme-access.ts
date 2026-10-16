import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { resolveSelectedTeamManagement, SelectedTeamManagementError, type UoaRosterDeps } from '@nessie/team-admin'
import { ThemeCatalogError } from './custom-themes.js'

export const themePermissions = async (
  deps: { prisma: PrismaClient }, actor: AuthorizedActionContext, rosterDeps: UoaRosterDeps = {},
) => {
  try { return await resolveSelectedTeamManagement(deps.prisma, actor, rosterDeps) } catch (error) {
    if (error instanceof SelectedTeamManagementError) throw new ThemeCatalogError(error.status,
      error.code === 'TEAM_REQUIRED' ? 'Select a team first.' : 'Team not found.')
    throw error
  }
}
