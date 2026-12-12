import {
  CommsContactMergeResultSchema,
  CommsContactRetryCrmInputSchema,
  CommsContactUnmergeInputSchema,
  CommsContactUnmergeResultSchema,
} from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { loadVisibleMerge, mergeCrmView, retryCrmMerge } from '../../services/comms/contacts/merge.js'
import { unmergeContacts } from '../../services/comms/contacts/unmerge.js'
import type { RouteDeps } from '../types.js'
import type { ContactRouteHelpers } from './contacts.js'

/**
 * A merge after the fact (contact-identities/merge.md §4, §7): undo it, or
 * finish its CRM step. Both answer 404 for a merge in a team the caller may
 * not see.
 */

const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsContactMergeRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  helpers: ContactRouteHelpers,
): void => {
  const { prisma } = deps
  const { contacts } = helpers

  const visibleMerge = async (
    actor: NonNullable<ReturnType<ContactRouteHelpers['actorFor']>>,
    id: string,
  ) => loadVisibleMerge(contacts, actor, id, await visibleCommsTeamIds(prisma, actor))

  app.post('/api/v1/comms/contact-merges/:id/unmerge', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactUnmergeInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const merge = await visibleMerge(actor, params.id)
    if (!merge) return sendApiError(reply, 404, 'MERGE_NOT_FOUND', 'Merge not found')
    try {
      const result = await unmergeContacts(contacts, actor, merge)
      await helpers.publishChange(merge.organizationId, merge.teamId)
      return createApiResponse(CommsContactUnmergeResultSchema.parse(result))
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/comms/contact-merges/:id/retry-crm', async (request, reply) => {
    const actor = helpers.mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(CommsContactRetryCrmInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const merge = await visibleMerge(actor, params.id)
    if (!merge) return sendApiError(reply, 404, 'MERGE_NOT_FOUND', 'Merge not found')
    try {
      const settled = await retryCrmMerge(contacts, actor, merge)
      return createApiResponse({
        crm: CommsContactMergeResultSchema.shape.crm.parse(mergeCrmView(settled)),
      })
    } catch (error) {
      if (helpers.sendKnownError(reply, error)) return reply
      throw error
    }
  })
}
