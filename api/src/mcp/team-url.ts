import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import type { RouteDeps } from '../routes/types.js'
import { resolveTeamAppUrl } from '../services/team-app-address.js'

/** Keep the team's path prefix when linking to an entity inside the app. */
export const teamUrlFor = (deps: RouteDeps, context: AuthorizedActionContext) =>
  async (path: string): Promise<string | undefined> => {
    const externalTeam = context.actionContext.uoaIdentity?.teamId
    const base = externalTeam && deps.teamHostBaseDomain
      ? await resolveTeamAppUrl(deps, externalTeam).catch(() => null)
      : resolveAdminOrigin(deps.config)
    return base ? base.replace(/\/$/, '') + path : undefined
  }
