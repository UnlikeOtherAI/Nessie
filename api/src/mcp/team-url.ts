import type { AuthorizedActionContext } from '@nessie/schemas'
import { interfaceAppUrl } from '../lib/family-origin.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import type { RouteDeps } from '../routes/types.js'
import { resolveTeamAppUrl } from '../services/team-app-address.js'

/** Keep the team's path prefix when linking to an entity inside the app. */
export const teamUrlFor = (deps: RouteDeps, context: AuthorizedActionContext) =>
  async (path: string, familyPath: string | null = path): Promise<string | undefined> => {
    const externalTeam = context.actionContext.uoaIdentity?.teamId
    const adminOrigin = () => resolveAdminOrigin(deps.config)
    const base = externalTeam
      ? await resolveTeamAppUrl(deps, externalTeam, adminOrigin).catch(() => null)
      : adminOrigin()
    if (!base) return undefined
    const route = base === interfaceAppUrl('family') ? familyPath : path
    return route ? base.replace(/\/$/, '') + route : undefined
  }
