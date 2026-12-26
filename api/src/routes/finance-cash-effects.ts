import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { listCashEffectProposals } from '../services/finance-cash-effects.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const location = z.union([
  z.object({ kind: z.enum(['accounts', 'transactions']) }).strict(),
  z.object({ kind: z.literal('transaction'), id: z.string().uuid().transform(value => value.toLowerCase()) }).strict(),
])

export function registerFinanceCashEffectRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get('/api/v1/finance/cash/effect-proposals', (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const target = parse(location, raw, reply)
    if (target) return listCashEffectProposals(deps.prisma, actor, target, entityRef)
  }))
}
