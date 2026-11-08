import type { FastifyInstance } from 'fastify'
import { connectT3Environment } from '@nessie/executor-manage'
import { z } from 'zod'
import { parseInput } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { sendT3EnvironmentError, T3EnvironmentRouteParams } from './t3-environment-directory.js'
import type { RouteDeps } from './types.js'

const expectedEnvironment = z.object({ expectedEnvironmentId: z.string().min(1) }).strict()

/** The human connect door must fail closed until both broker and durable credential custody are bound. */
export const registerT3EnvironmentAuthRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/t3/environments/:routeKey/connect', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(T3EnvironmentRouteParams, request.params, reply)
    const body = parseInput(expectedEnvironment, request.body, reply)
    if (!params || !body) return reply
    try {
      return await connectT3Environment(deps.prisma, actor, resolvePublicOrigin(request, deps.config), {
        routeKey: params.routeKey, expectedEnvironmentId: body.expectedEnvironmentId,
      })
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
}
