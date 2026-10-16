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
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { combinedStanding } from '../../services/comms/contacts/access.js'
import { suggestionNotFound } from '../../services/comms/contacts/errors.js'
import { sendContactForbidden } from './contact-http.js'
import {
  loadVisibleSuggestions,
  resolveSuggestion,
  suggestionContactIds,
  suggestionViews,
} from '../../services/comms/contacts/suggestion-rows.js'
import type { ContactRouteDeps, ContactRouteHelpers } from './contacts.js'

/**
 * Merge suggestions (contact-identities/api.md §2): the ranked list the
 * Contacts view and the Dashboard card read, and the two answers a person
 * gives a claim. A claim is visible iff its team is, and a link claim whose
 * record the caller cannot read is neither listed nor counted.
 */

const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsContactSuggestionRoutes = (
  app: FastifyInstance,
  deps: ContactRouteDeps,
  helpers: ContactRouteHelpers,
): void => {
  const { prisma } = deps
  const { contacts } = helpers

  app.get('/api/comms/contact-suggestions', async (request, reply) => {
    const actor = helpers.actorFor(request, reply)
    const query = actor && parseInput(CommsContactSuggestionListQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    const scope = await resolveCommsConversationScope(prisma, actor, query.teamId)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    // parseInput types the schema's input side; the defaults have applied.
    const limit = query.limit ?? 25
    const visible = await loadVisibleSuggestions(contacts, actor, {
      teamIds: query.teamId ? [query.teamId] : scope.teamIds,
      status: query.status ?? 'open',
    })
    const pageCount = Math.max(1, Math.ceil(visible.length / limit))
    const page = Math.min(query.page ?? 1, pageCount)
    const rows = await suggestionViews(contacts, actor, scope,
      visible.slice((page - 1) * limit, page * limit))
    return createApiResponse(CommsContactSuggestionListResponseSchema.parse({
      rows, page, pageCount, total: visible.length,
    }))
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
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    const from = to === 'dismissed' ? 'open' : 'dismissed'
    const row = teamIds.length === 0 ? null : await prisma.commsContactSuggestion.findFirst({
      where: { id: params.id, organizationId: actor.tenant.organizationId, teamId: { in: teamIds }, status: from },
    })
    // A link claim the caller cannot read is withheld here as in the list.
    const shown = row && (await loadVisibleSuggestions(contacts, actor, {
      teamIds: [row.teamId], status: from, contactId: row.contactId,
    })).find((visible) => visible.row.id === row.id)
    if (!row || !shown) {
      helpers.sendKnownError(reply, suggestionNotFound())
      return reply
    }
    const standing = await combinedStanding(prisma, actor, suggestionContactIds(row))
    if (!standing.canAct) return sendContactForbidden(reply, standing)
    const changed = await prisma.$transaction((tx) =>
      resolveSuggestion(tx, { row, actorUserId: actor.actor.actorId, to }))
    if (!changed) {
      helpers.sendKnownError(reply, suggestionNotFound())
      return reply
    }
    await helpers.publishChange(row.organizationId, row.teamId)
    const scope = await resolveCommsConversationScope(prisma, actor)
    const updated = await prisma.commsContactSuggestion.findUniqueOrThrow({ where: { id: row.id } })
    const [view] = await suggestionViews(contacts, actor, scope!, [{ row: updated, record: shown.record }])
    if (!view) {
      helpers.sendKnownError(reply, suggestionNotFound())
      return reply
    }
    return createApiResponse(CommsContactSuggestionSchema.parse(view))
  }

  app.post('/api/comms/contact-suggestions/:id/dismiss', answer('dismissed'))
  app.post('/api/comms/contact-suggestions/:id/reopen', answer('open'))
}
