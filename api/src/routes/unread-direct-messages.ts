import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { UnreadDirectMessagesResponseSchema } from '@nessie/schemas'

import { createApiResponse, parseOutput } from '../lib/api.js'
import { listUnreadDirectMessages } from '../services/unread-direct-messages.js'
import { summarizeUnreadDirectMessages } from '../services/unread-direct-message-summary.js'
import { UnreadDirectMessageSummarySchema } from '@nessie/schemas'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { MessageDisclosureReadAuthority } from '../services/message-disclosure-read-model.js'
import type { RouteDeps } from './types.js'

type UnreadDirectMessageRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor'>
  & Pick<MessageDisclosureReadAuthority, 'uoaEntitlementsDeps'>

export const registerUnreadDirectMessageRoutes = (app: FastifyInstance, deps: UnreadDirectMessageRouteDeps): void => {
  app.get('/api/direct-messages/unread/summary', { config: { reuseUoaRead: true } }, async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const summary = await summarizeUnreadDirectMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      uoaReadScope: requestUoaReadOf(actorContext), uoaEntitlementsDeps: deps.uoaEntitlementsDeps,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(parseOutput(UnreadDirectMessageSummarySchema, summary))
  })
  app.get('/api/direct-messages/unread', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply

    const items = await listUnreadDirectMessages(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(UnreadDirectMessagesResponseSchema.parse({ items }))
  })
}
