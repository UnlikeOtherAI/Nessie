import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CommsConversationScope } from '@nessie/team-admin'

import { visibleCommsEndpointWhere, visibleCommsTeamIds } from './access.js'

/**
 * A person's Clients scope. The query itself — `commsConversationWhere`, its
 * orders and cursors — is the one shared definition in `@nessie/team-admin`
 * (`comms-conversation-query.ts`), re-exported here for the API's callers.
 */
export {
  COMMS_INBOX_ORDER, commsConversationOrder, commsConversationsAfter, commsConversationWhere, commsScopeTeamIds,
  countOpenCommsConversations, decodeCommsConversationCursor, encodeCommsConversationCursor,
  type CommsConversationCriteria, type CommsConversationCursor, type CommsConversationScope,
} from '@nessie/team-admin'

/**
 * Resolve the caller's Clients scope. A `teamId` outside the teams the caller
 * may see answers null, so the route refuses it with 404 instead of answering
 * an empty page for a team that should not be named at all.
 */
export const resolveCommsConversationScope = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamId?: string,
): Promise<CommsConversationScope | null> => {
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  if (teamId !== undefined && !teamIds.includes(teamId)) return null
  const organizationId = actor.tenant.organizationId
  return {
    organizationId,
    actorUserId: actor.actor.actorId,
    teamIds,
    endpoints: await prisma.commsEndpoint.findMany({
      where: await visibleCommsEndpointWhere(prisma, actor, teamIds),
      select: { id: true, teamId: true },
      orderBy: { id: 'asc' },
    }),
  }
}

