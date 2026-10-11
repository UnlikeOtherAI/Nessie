import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { BrowserTargetSchema } from '@nessie/schemas'
import { KelpieError } from '@nessie/runtime/kelpie'
import { listBrowserTargets } from '../services/browser-inventory.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const Query = z.object({ threadId: z.string().uuid().optional() }).strict()
export const registerBrowserRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/browsers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(Query, request.query, reply, 'query')
    if (!query) return reply
    try {
      const targets = await listBrowserTargets(deps.prisma, actor, query.threadId)
      return createApiResponse(BrowserTargetSchema.array().parse(targets))
    }
    catch (error) {
      if (!(error instanceof KelpieError)) throw error
      sendApiError(reply, error.statusCode, error.code, error.message)
      return reply
    }
  })
}
