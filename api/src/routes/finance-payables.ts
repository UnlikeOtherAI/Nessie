import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { FinancePayableEntryQuerySchema, FinancePayableProposalQuerySchema, FinancePayableQuerySchema,
  FinancePayableRequestSchema, UnpaidBillQuerySchema } from '@nessie/schemas/finance-payables'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { listFinancePayableProposals } from '../services/finance-payables/proposals.js'
import { readFinancePayableEntries, readFinancePayables, saveFinancePayable } from '../services/finance-payables/service.js'
import { readUnpaidBills } from '../services/finance-payables/unpaid-bills.js'
import { listFinanceBookProposals, readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

export function registerFinancePayableRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const base = '/api/v1/finance/cash/payables'
  app.get(base, (request, reply) => run(request, reply, false, actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinancePayableQuerySchema, raw, reply)
    return query ? readFinancePayables(deps.prisma, actor, query, { entityId: entityRef }) : Promise.resolve()
  }))
  app.get(base + '/unpaid', (request, reply) => run(request, reply, false, actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(UnpaidBillQuerySchema, raw, reply)
    return query ? readUnpaidBills(deps.prisma, actor, query, { entityId: entityRef }) : Promise.resolve()
  }))
  app.get(base + '/proposals', (request, reply) => run(request, reply, false, actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinancePayableProposalQuerySchema, raw, reply)
    return query ? listFinanceBookProposals(deps.prisma, actor.tenant, entityRef,
      () => listFinancePayableProposals(deps.prisma, actor, query)) : Promise.resolve()
  }))
  app.get(base + '/payment-entries', (request, reply) => run(request, reply, false, actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinancePayableEntryQuerySchema, raw, reply)
    return query ? readFinancePayableEntries(deps.prisma, actor, query, { entityId: entityRef }) : Promise.resolve()
  }))
  app.post(base, (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query } = readFinanceEntityQuery(request)
    if (!parse(z.object({}).strict(), query, reply)) return
    const input = parse(FinancePayableRequestSchema, request.body, reply)
    if (!input) return
    const result = await saveFinancePayable(deps.prisma, actor, input.key, input.command, undefined,
      { entityId: entityRef })
    return FinanceCashResultSchema.parse(result)
  }))
}
