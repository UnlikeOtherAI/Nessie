import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { listFinanceReceiptProposals } from '../services/finance-receipt-proposals.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const id = z.string().uuid().transform(value => value.toLowerCase())
const receipt = z.object({ receiptId: id }).strict()
const empty = z.object({}).strict()

export function registerFinanceReceiptProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const path = '/api/finance/cash/receipts/:receiptId/proposals'
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    const params = parse(receipt, request.params, reply)
    if (!params || !parse(empty, request.query, reply)) return undefined
    return listFinanceReceiptProposals(deps.prisma, actor, params.receiptId)
  }))
}
