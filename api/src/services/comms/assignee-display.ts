import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { HistoricalPeopleReadError, type HistoricalPeopleDeps } from '@nessie/team-admin'

import { organizationPersonNames } from '../organization-person-names.js'

/** Only admitted conversation references, after selected-team/stream access has passed. */
export const commsAssigneeNames = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversations: readonly { organizationId: string; assignedUserId: string | null }[],
  deps: HistoricalPeopleDeps = {},
): Promise<ReadonlyMap<string, string | null>> => {
  if (actor.actor.actorType !== 'user'
    || conversations.some(row => row.organizationId !== actor.tenant.organizationId)) {
    throw new HistoricalPeopleReadError(403)
  }
  return organizationPersonNames(prisma, {
    organizationId: actor.tenant.organizationId,
    viewerUserId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity,
  }, deps)(conversations.flatMap(row => row.assignedUserId ? [row.assignedUserId] : []))
}
