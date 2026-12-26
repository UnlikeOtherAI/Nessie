import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { bankMatchProposals, listFinanceStatementProposals } from '../services/finance-bank-proposals.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const record = z.object({ id: z.string().uuid().transform(value => value.toLowerCase()) }).strict()
const empty = z.object({}).strict()

export function registerFinanceBankProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get('/api/v1/finance/cash/statements/:id/proposals', (request, reply) => run(request, reply, false, async actor => {
    const params = parse(record, request.params, reply)
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!params || !parse(empty, raw, reply)) return undefined
    return listFinanceStatementProposals(deps.prisma, actor, { statementId: params.id, entityRef })
  }))
  app.get('/api/v1/finance/cash/bank-lines/:id/proposals', (request, reply) => run(request, reply, false, async actor => {
    const params = parse(record, request.params, reply)
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!params || !parse(empty, raw, reply)) return undefined
    return bankMatchProposals.list(deps.prisma, actor,
      { path: ['intent', 'command', 'lineId'], equals: params.id }, { entityRef })
  }))
  app.get('/api/v1/finance/cash/statement-import-proposals', (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return undefined
    return listFinanceStatementProposals(deps.prisma, actor, { entityRef })
  }))
}
