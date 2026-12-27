import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashClassificationParamsSchema, FinanceCashClassificationQuerySchema,
  FinanceCashClassificationRequestSchema, FinanceCashLabelRequestSchema } from '@nessie/schemas/finance-cash-classification'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { readCashClassification } from '../services/finance-cash/classification-read.js'
import { saveCashClassificationChange } from '../services/finance-cash/classification-write.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const labels = '/api/v1/finance/cash/labels'
const classification = '/api/v1/finance/cash/transactions/:id/classification'
const empty = z.object({}).strict()

export function registerFinanceCashClassificationRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(labels, (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    return readCashClassification(deps.prisma, actor, undefined, undefined, { entityId: entityRef })
  }))
  app.post(labels, (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const input = parse(FinanceCashLabelRequestSchema, request.body, reply)
    if (input) return FinanceCashResultSchema.parse(await saveCashClassificationChange(deps.prisma, actor,
      input.key, { label: input.command }, { entityId: entityRef }))
  }))
  app.get(classification, (request, reply) => run(request, reply, false, async actor => {
    const params = parse(FinanceCashClassificationParamsSchema, request.params, reply)
    if (!params) return
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinanceCashClassificationQuerySchema, raw, reply)
    if (query) return readCashClassification(deps.prisma, actor,
      { entryId: params.id, before: query.before, attribution: Boolean(query.attribution) },
      query.attribution === 'names' ? deps.personDisplays : undefined, { entityId: entityRef })
  }))
  app.post(classification, (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const params = parse(FinanceCashClassificationParamsSchema, request.params, reply)
    if (!params) return
    const input = parse(FinanceCashClassificationRequestSchema, request.body, reply)
    if (input) return FinanceCashResultSchema.parse(await saveCashClassificationChange(deps.prisma, actor,
      input.key, { entryId: params.id, classification: input.command }, { entityId: entityRef }))
  }))
}
