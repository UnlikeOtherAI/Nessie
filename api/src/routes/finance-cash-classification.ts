import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashClassificationParamsSchema, FinanceCashClassificationQuerySchema,
  FinanceCashClassificationRequestSchema, FinanceCashLabelRequestSchema } from '@nessie/schemas/finance-cash-classification'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { readCashClassification } from '../services/finance-cash/classification-read.js'
import { saveCashClassificationChange } from '../services/finance-cash/classification-write.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const labels = '/api/v1/finance/cash/labels'
const classification = '/api/v1/finance/cash/transactions/:id/classification'
const empty = z.object({}).strict()

export function registerFinanceCashClassificationRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(labels, (request, reply) => run(request, reply, false, async actor => {
    if (!parse(empty, request.query, reply)) return
    return readCashClassification(deps.prisma, actor)
  }))
  app.post(labels, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceCashLabelRequestSchema, request.body, reply)
    if (input) return FinanceCashResultSchema.parse(await saveCashClassificationChange(deps.prisma, actor,
      input.key, { label: input.command }))
  }))
  app.get(classification, (request, reply) => run(request, reply, false, async actor => {
    const params = parse(FinanceCashClassificationParamsSchema, request.params, reply)
    if (!params) return
    const query = parse(FinanceCashClassificationQuerySchema, request.query, reply)
    if (query) return readCashClassification(deps.prisma, actor,
      { entryId: params.id, before: query.before, attribution: Boolean(query.attribution) }, query.attribution === 'names' ? deps.personDisplays : undefined)
  }))
  app.post(classification, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const params = parse(FinanceCashClassificationParamsSchema, request.params, reply)
    if (!params) return
    const input = parse(FinanceCashClassificationRequestSchema, request.body, reply)
    if (input) return FinanceCashResultSchema.parse(await saveCashClassificationChange(deps.prisma, actor,
      input.key, { entryId: params.id, classification: input.command }))
  }))
}
