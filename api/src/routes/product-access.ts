import type { FastifyInstance } from 'fastify'
import { createApiResponse } from '../lib/api.js'
import { readProductAccess } from '../services/product-access.js'
import type { RouteDeps } from './types.js'

export const registerProductAccessRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/product-access', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(await readProductAccess(deps.prisma, actor))
  })
}
