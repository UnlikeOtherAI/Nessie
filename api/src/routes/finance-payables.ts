import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { FinancePayableEntryQuerySchema, FinancePayableProposalQuerySchema, FinancePayableQuerySchema,
  FinancePayableRequestSchema, UnpaidBillQuerySchema } from '@nessie/schemas/finance-payables'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { listFinancePayableProposals } from '../services/finance-payables/proposals.js'
import { readFinancePayableEntries, readFinancePayables, saveFinancePayable } from '../services/finance-payables/service.js'
import { readUnpaidBills } from '../services/finance-payables/unpaid-bills.js'
import type { RouteDeps } from './types.js'

export function registerFinancePayableRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const base = '/api/v1/finance/cash/payables'
  app.get(base, (request, reply) => run(request, reply, false, actor => {
    const query = parse(FinancePayableQuerySchema, request.query, reply)
    return query ? readFinancePayables(deps.prisma, actor, query) : Promise.resolve()
  }))
  app.get(base + '/unpaid', (request, reply) => run(request, reply, false, actor => {
    const query = parse(UnpaidBillQuerySchema, request.query, reply)
    return query ? readUnpaidBills(deps.prisma, actor, query) : Promise.resolve()
  }))
  app.get(base + '/proposals', (request, reply) => run(request, reply, false, actor => {
    const query = parse(FinancePayableProposalQuerySchema, request.query, reply)
    return query ? listFinancePayableProposals(deps.prisma, actor, query) : Promise.resolve()
  }))
  app.get(base + '/payment-entries', (request, reply) => run(request, reply, false, actor => {
    const query = parse(FinancePayableEntryQuerySchema, request.query, reply)
    return query ? readFinancePayableEntries(deps.prisma, actor, query) : Promise.resolve()
  }))
  app.post(base, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(z.object({}).strict(), request.query, reply)) return
    const input = parse(FinancePayableRequestSchema, request.body, reply)
    if (!input) return
    const result = await saveFinancePayable(deps.prisma, actor, input.key, input.command)
    return FinanceCashResultSchema.parse(result)
  }))
}
