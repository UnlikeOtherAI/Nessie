import { CrmAuthorityParamsSchema, CrmRecordWatchResponseSchema, CrmWatchWriteSchema } from '@nessie/schemas'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { parseInput } from '../../lib/api.js'
import { createCrmRecordWatchService } from '../../services/comms/crm-records/watch.js'
import type { CrmProfileDeps } from '../../services/comms/crm-records/access.js'
import type { registerCrmProfileRoutes } from './crm-profiles.js'

const Params = CrmAuthorityParamsSchema.extend({ objectId: z.string().uuid(), recordId: z.string().uuid() }).strict()
const BASE = '/api/comms/crm-profiles/:provider/:teamId/objects/:objectId/records/:recordId/watch'
export const registerCrmRecordWatchRoutes = (app: FastifyInstance, deps: CrmProfileDeps,
  handlers: Parameters<typeof registerCrmProfileRoutes>[2]) => {
  const service = createCrmRecordWatchService(deps)
  app.get(`${BASE}/targets`, async (request, reply) => {
    const actor = handlers.actorFor(request, reply)
    const params = parseInput(Params, request.params, reply)
    if (!actor || !params) return reply
    return handlers.answer(reply, () => service.targets(actor, params))
  })
  app.get(BASE, async (request, reply) => {
    const actor = handlers.actorFor(request, reply)
    const params = parseInput(Params, request.params, reply)
    if (!actor || !params) return reply
    return handlers.answer(reply, async () => CrmRecordWatchResponseSchema.parse(await service.get(actor, params)))
  })
  app.put(BASE, async (request, reply) => {
    const actor = handlers.actorFor(request, reply, true)
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(CrmWatchWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return handlers.answer(reply, async () =>
      CrmRecordWatchResponseSchema.parse(await service.save(actor, params, body)))
  })
}
