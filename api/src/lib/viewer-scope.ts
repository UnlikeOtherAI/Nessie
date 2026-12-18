import { guestReachOf, selectedTeamIdOf, type GuestReach } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayInput, ProjectViewer } from '@nessie/team-admin'

import type { MessageDisplayScope } from '../services/message-author-display.js'

/**
 * The two shapes a request's caller takes when it reads projects and people.
 * One implementation, so a route opened to project guests
 * (docs/plans/2026-12-17-project-guests) asks the same question as every
 * other route.
 */

/**
 * Who is asking about a project, inside the selected team. A guest's viewer
 * carries their projects (`reach`); its team stays the no-team id, so code
 * that has not been taught the reach finds nothing.
 */
export const projectViewerOf = (actorContext: AuthorizedActionContext): ProjectViewer => {
  const reach = guestReachOf(actorContext.tenant)
  return {
    isOrganizationAdmin: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
    ...(reach ? { reach } : {}),
  }
}

/**
 * Where people's names and pictures are read for this caller: their team, or,
 * for a guest, the team of their projects read as Nessie itself, since
 * UnlikeOtherAI answers no roster read made as a guest. Callers pass only
 * people they have already decided the caller may see.
 */
export const personDisplayScopeOf = (
  actorContext: AuthorizedActionContext,
): Omit<LivePersonDisplayInput, 'userIds'> => {
  const reach = guestReachOf(actorContext.tenant)
  return {
    organizationId: actorContext.tenant.organizationId,
    teamId: reach?.teamId ?? selectedTeamIdOf(actorContext.tenant),
    ...(actorContext.actionContext.uoaIdentity ? { identity: actorContext.actionContext.uoaIdentity } : {}),
    ...(reach ? { asProduct: true } : {}),
  }
}

/** `{ reach }` for a project guest, nothing for anybody else: spread into a reader's input. */
export const guestReachArm = (actorContext: Pick<AuthorizedActionContext, 'tenant'>): { reach?: GuestReach } => {
  const reach = guestReachOf(actorContext.tenant)
  return reach ? { reach } : {}
}

/** `personDisplayScopeOf` in the shape message authors are drawn with. */
export const messageDisplayScopeOf = (actorContext: AuthorizedActionContext): MessageDisplayScope => {
  const { organizationId, teamId, identity, asProduct } = personDisplayScopeOf(actorContext)
  return { organizationId, teamId, ...(identity ? { uoaIdentity: identity } : {}), ...(asProduct ? { asProduct } : {}) }
}
