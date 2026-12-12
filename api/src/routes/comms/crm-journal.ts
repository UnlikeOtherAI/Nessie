import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  CrmAuthorityParamsSchema, CrmJournalQuerySchema, CrmJournalWriteSchema, CrmJournalPageSchema,
  CrmRelationshipContextSchema, CrmMutationResultSchema, CrmContinuationSchema,
} from '@nessie/schemas'
import { parseInput } from '../../lib/api.js'
import { createCrmJournalService } from '../../services/comms/crm-records/journal.js'
import type { CrmProfileDeps } from '../../services/comms/crm-records/access.js'
import type { registerCrmProfileRoutes } from './crm-profiles.js'

const Params = CrmAuthorityParamsSchema.extend({
  objectId: z.string().min(1).max(200), recordId: z.string().uuid(),
})
const BASE = '/api/v1/comms/crm-profiles/:provider/:teamId/objects/:objectId/records/:recordId/journal'
export const registerCrmJournalRoutes = (app: FastifyInstance, deps: CrmProfileDeps,
  { actorFor, answer }: Parameters<typeof registerCrmProfileRoutes>[2]) => {
  const service = createCrmJournalService(deps)
  for (const kind of ['timeline', 'context'] as const) {
    app.get(`${BASE}/${kind}`, async (request, reply) => {
      const actor = actorFor(request, reply)
      const params = parseInput(Params, request.params, reply)
      const query = parseInput(CrmJournalQuerySchema, request.query, reply)
      if (!actor || !params || !query) return reply
      return answer(reply, async () => {
        const page = await service.read(actor, params, kind, query)
        return kind === 'timeline' ? CrmJournalPageSchema.parse(page) : CrmRelationshipContextSchema.parse(page)
      })
    })
  }
  app.post(BASE, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(CrmJournalWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () => CrmMutationResultSchema.parse(await service.write(actor, params, body)))
  })
  app.post(`${BASE}/continue`, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(Params, request.params, reply)
    const body = parseInput(CrmContinuationSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return answer(reply, async () =>
      CrmMutationResultSchema.parse(await service.confirm(actor, params, body.continuation)))
  })
}
