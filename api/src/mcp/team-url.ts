import type { AuthorizedActionContext } from '@nessie/schemas'
import { readTeamInterface } from '@nessie/team-admin'
import { interfaceAppUrl } from '../lib/family-origin.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import type { RouteDeps } from '../routes/types.js'
import { resolveTeamAppUrl } from '../services/team-app-address.js'

/** Keep the team's path prefix when linking to an entity inside the app. */
export const teamUrlFor = (deps: RouteDeps, context: AuthorizedActionContext) =>
  async (path: string, familyPath: string | null = path): Promise<string | undefined> => {
    const externalTeam = context.actionContext.uoaIdentity?.teamId
    // Local teams have no UOA address lookup to distinguish a family from a work team.
    if (!externalTeam && familyPath === null && context.tenant.teamId
      && await readTeamInterface(deps.prisma, context.tenant.teamId) === 'family') return undefined
    const adminOrigin = () => resolveAdminOrigin(deps.config)
    const base = externalTeam
      ? await resolveTeamAppUrl(deps, externalTeam, adminOrigin).catch(() => null)
      : adminOrigin()
    if (!base) return undefined
    const route = base === interfaceAppUrl('family') ? familyPath : path
    return route ? base.replace(/\/$/, '') + route : undefined
  }
