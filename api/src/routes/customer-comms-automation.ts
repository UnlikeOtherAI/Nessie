import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { CommsConversationChangeError } from '../services/comms/conversation-changes.js'
import { resumeCommsConversationAutomation } from '../services/comms/conversation-resume.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { publishCommsTeamHint } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const ResumeInputSchema = z.object({ expectedRevision: z.number().int().positive() }).strict()

export const registerCustomerCommsAutomationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/v1/comms/conversations/:id/automation/resume', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ResumeInputSchema, request.body, reply)
    if (!params || !input) return reply
    try {
      const resumed = await resumeCommsConversationAutomation(
        prisma, actor, params.id, input.expectedRevision,
      )
      publishCommsTeamHint(deps.realtimeHub, actor)
      return createApiResponse(resumed)
    } catch (error) {
      if (!(error instanceof CommsConversationChangeError)) throw error
      return sendApiError(reply, error.status, error.code, error.message)
    }
  })
}
