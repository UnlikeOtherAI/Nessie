import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'

import type { RouteDeps } from '../../routes/types.js'
import { readRequestTeamName } from '../request-team-name.js'
import type { AccountViewer } from './account-sources.js'

export const accountViewer = (actor: AuthorizedActionContext,
  deps?: Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>): AccountViewer => ({
  isManager: isAdminActor(actor),
  isOrganizationAdmin: isAdminActor(actor),
  organizationId: actor.tenant.organizationId,
  teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId,
  actorContext: actor,
  ...(deps ? {
    // Live UOA reads for an assured session are signed through this resolver.
    assuranceResolver: deps.uoaAssuranceResolver,
    readTeamName: (teamId: string) => readRequestTeamName(deps.prisma, actor, teamId,
      { assuranceResolver: deps.uoaAssuranceResolver }),
  } : {}),
})
