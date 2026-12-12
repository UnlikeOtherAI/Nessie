import { SAVED_REPLY_EXPORT_MAX_BYTES, SavedReplyImportBodySchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { importSavedReplyDrafts, SavedReplyImportError } from '../../services/comms/saved-reply-import.js'
import { checkPolicy } from '../../services/policy.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import { requestIds, type createKnowledgeAccess, type KnowledgeRouteDeps } from '../knowledge-base-access.js'

const Params = z.object({ spaceId: z.string().uuid() }).strict()

export const registerSavedReplyImportRoute = (
  app: FastifyInstance, deps: KnowledgeRouteDeps, knowledge: ReturnType<typeof createKnowledgeAccess>,
) => {
  app.post('/api/knowledge-base/spaces/:spaceId/saved-reply-import', {
    bodyLimit: 2 * SAVED_REPLY_EXPORT_MAX_BYTES + 1024,
  }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(SavedReplyImportBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(await importSavedReplyDrafts({ prisma: deps.prisma, knowledge, checkPolicy,
        auditRequest: requestIds(request) },
        actor, params.spaceId, body.exportJson))
    } catch (error) {
      if (error instanceof SavedReplyImportError) return sendApiError(reply, error.status, error.code, error.message)
      throw error
    }
  })
}
