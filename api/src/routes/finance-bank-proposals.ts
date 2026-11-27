import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { listFinanceStatementProposals } from '../services/finance-bank-proposals.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const statement = z.object({ id: z.string().uuid().transform(value => value.toLowerCase()) }).strict()
const empty = z.object({}).strict()

export function registerFinanceBankProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get('/api/finance/cash/statements/:id/proposals', (request, reply) => run(request, reply, false, async actor => {
    const params = parse(statement, request.params, reply)
    if (!params || !parse(empty, request.query, reply)) return undefined
    return listFinanceStatementProposals(deps.prisma, actor, params.id)
  }))
  app.get('/api/finance/cash/statement-import-proposals', (request, reply) => run(request, reply, false, async actor => {
    if (!parse(empty, request.query, reply)) return undefined
    return listFinanceStatementProposals(deps.prisma, actor)
  }))
}
