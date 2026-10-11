import type { FastifyInstance } from 'fastify'
import { CommsReplyInputSchema } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { CommsReplyFailure, sendHumanCommsReply } from '../services/comms/reply.js'
import type { CommsMetaRuntime } from './comms/meta-runtime.js'
import type { CommsSmsRuntime } from '@nessie/team-admin'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

export const registerCustomerCommsReplyRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  meta: CommsMetaRuntime | null = null,
  sms: CommsSmsRuntime | null = null,
): void => {
  const metaReplies = meta
    ? { client: meta.client, humanAgentTag: meta.config.humanAgentTag } : null
  app.post('/api/comms/conversations/:id/replies', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsReplyInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const result = await sendHumanCommsReply({
        prisma: deps.prisma,
        encryptionSecret: deps.encryptionKeyRing,
        threadTokenSecret: deps.authSecret,
        meta: metaReplies,
        sms,
        fileService: deps.fileService,
      }, actor, params.id, input)
      return createApiResponse(result)
    } catch (error) {
      if (error instanceof CommsReplyFailure) {
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    }
  })
}
