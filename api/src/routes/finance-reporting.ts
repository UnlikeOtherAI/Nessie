import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { FinanceConversionPreviewSchema, FinanceConversionRequestSchema, FinanceReportingQuerySchema,
  FinanceReportingRequestSchema } from '@nessie/schemas/finance-reporting'
import { previewFinanceConversion, readFinanceReporting, saveFinanceReporting } from '../services/finance-reporting/service.js'
import { createFinanceNativeRouteBoundary, financeNativeTransportOutput as output,
  parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const base = '/api/v1/finance/cash/preferences'
const empty = z.object({}).strict()
export function registerFinanceReportingRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    const query = parse(FinanceReportingQuerySchema, request.query, reply)
    if (query) return readFinanceReporting(deps.prisma, actor, query)
  }))
  app.post(base, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceReportingRequestSchema, request.body, reply)
    if (!input) return
    const saved = await saveFinanceReporting(deps.prisma, actor, input.key, input.command)
    return output(FinanceCashResultSchema, saved)
  }))
  app.post(base + '/conversion', (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceConversionRequestSchema, request.body, reply)
    if (input) return output(FinanceConversionPreviewSchema, await previewFinanceConversion(deps.prisma, actor, input))
  }))
}
