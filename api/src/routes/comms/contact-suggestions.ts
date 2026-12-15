import {
  CommsContactDismissInputSchema,
  CommsContactReopenInputSchema,
  CommsContactSuggestionListQuerySchema,
  CommsContactSuggestionListResponseSchema,
  CommsContactSuggestionSchema,
} from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import { changeContactSuggestion, listContactSuggestions } from '../../services/comms/contacts/suggestion-actions.js'
import type { RouteDeps } from '../types.js'
import type { ContactRouteHelpers } from './contacts.js'

/**
 * Merge suggestions (contact-identities/api.md §2): the ranked list the
 * Contacts view and the Dashboard card read, and the two answers a person
 * gives a claim. A claim is visible iff its team is, and a link claim whose
 * record the caller cannot read is neither listed nor counted.
 */

const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsContactSuggestionRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  helpers: ContactRouteHelpers,
): void => {
  const { prisma } = deps
  const { contacts } = helpers

  app.get('/api/v1/comms/contact-suggestions', async (request, reply) => {
    const actor = helpers.actorFor(request, reply)
    const query = actor && parseInput(CommsContactSuggestionListQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    return createApiResponse(CommsContactSuggestionListResponseSchema.parse(
      await listContactSuggestions(contacts, actor, scope, {
        ...query, status: query.status ?? 'open', page: query.page ?? 1, limit: query.limit ?? 25,
      }),
    ))
  })

  const answer = (to: 'dismissed' | 'open') => async (
    request: Parameters<ContactRouteHelpers['actorFor']>[0],
    reply: Parameters<ContactRouteHelpers['actorFor']>[1],
  ) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && (to === 'dismissed'
      ? parseInput(CommsContactDismissInputSchema, request.body, reply)
      : parseInput(CommsContactReopenInputSchema, request.body, reply))
    if (!actor || !params || !body) return reply
    try {
      const view = await changeContactSuggestion(contacts, actor, params.id, to, helpers.publishChange)
      return createApiResponse(CommsContactSuggestionSchema.parse(view))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  }

  app.post('/api/v1/comms/contact-suggestions/:id/dismiss', answer('dismissed'))
  app.post('/api/v1/comms/contact-suggestions/:id/reopen', answer('open'))
}
