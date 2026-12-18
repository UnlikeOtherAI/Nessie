import type { FastifyInstance } from 'fastify'
import { BuilderellaComputersSchema, BuilderellaDispatchSchema } from '@nessie/schemas'
import { dispatchBuilderella, readBuilderellaComputers } from '@nessie/executor-manage'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const root = '/api/v1/executors/dev/builderella'
export function registerBuilderellaRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.get(root, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(BuilderellaComputersSchema.parse(await readBuilderellaComputers(deps.prisma, actor)))
  })
  app.post(root + '/exchange', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(BuilderellaDispatchSchema, request.body, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    const answer = await dispatchBuilderella(deps.prisma, actor, input)
    if (!answer) return sendApiError(reply, 503, 'UNAVAILABLE', 'Builderella is unavailable on this Computer.')
    return createApiResponse(answer)
  })
}
