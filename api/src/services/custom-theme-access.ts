import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveSelectedTeamManagement, SelectedTeamManagementError, type UoaRosterDeps } from '@nessie/team-admin'
import { ThemeCatalogError } from './custom-themes.js'
import type { RouteDeps } from '../routes/types.js'

export const themePermissions = async (
  deps: RouteDeps, actor: AuthorizedActionContext, rosterDeps: UoaRosterDeps = {},
) => {
  try { return await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }) } catch (error) {
    if (error instanceof SelectedTeamManagementError) throw new ThemeCatalogError(error.status,
      error.code === 'TEAM_REQUIRED' ? 'Select a team first.' : 'Team not found.')
    throw error
  }
}
