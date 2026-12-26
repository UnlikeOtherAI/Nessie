import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { listFinanceReceiptProposals } from '../services/finance-receipt-proposals.js'
import { listCashEffectProposals } from '../services/finance-cash-effects.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { listFinanceBookProposals, readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const id = z.string().uuid().transform(value => value.toLowerCase())
const receipt = z.object({ receiptId: id }).strict()
const query = z.object({ include: z.literal('voiding').optional() }).strict()

export function registerFinanceReceiptProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const path = '/api/v1/finance/cash/receipts/:receiptId/proposals'
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    const params = parse(receipt, request.params, reply)
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const filter = parse(query, raw, reply)
    if (!params || !filter) return undefined
    const posting = listFinanceBookProposals(deps.prisma, actor.tenant, entityRef,
      () => listFinanceReceiptProposals(deps.prisma, actor, params.receiptId))
    if (!filter.include) return posting
    const voiding = listFinanceBookProposals(deps.prisma, actor.tenant, entityRef,
      () => listCashEffectProposals(deps.prisma, actor, { kind: 'receipt', id: params.receiptId }))
    return (await Promise.all([posting, voiding])).flat()
  }))
}
