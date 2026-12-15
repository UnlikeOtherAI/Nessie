import type { FastifyInstance } from 'fastify'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/** Retired configuration writes cannot recreate a second machine authority. */
export const registerTriggerMachineAccessRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.post('/api/v1/workflows/triggers/:triggerId/machine-access', async (request, reply) => {
    if (!deps.requireActorContext(request, reply)) return reply
    sendApiError(reply, 410, 'MACHINE_ACCESS_RETIRED',
      'Ticket work uses the agent access configured in Computers. Configure its workflow with Project Manager.')
    return reply
  })
}
