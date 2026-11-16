import type { MeResponse } from '@nessie/schemas'
import { getBaseUrl } from '../lib/api-client'
import { activateTeamContent } from '../lib/team-content-context'

/** All accepted session paths activate the same browser content boundary. */
export const activateSessionTeamContent = (me: MeResponse): void => {
  activateTeamContent({ apiOrigin: getBaseUrl() || window.location.origin,
    userId: me.user.id, organizationId: me.context.organizationId, teamId: me.context.teamId })
}
