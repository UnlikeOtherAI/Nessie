import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceDebtAdjustmentProposalSchema, FinanceDebtProposalTargetSchema } from '@nessie/schemas/finance-native-transport'
import { associationRemappingProposals, recordDisputeProposals, resolveDisputeProposals }
  from '../services/finance-native-proposals/debt-adjustments.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

export function registerFinanceDebtAdjustmentProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get('/api/v1/finance/native/debt-adjustments/proposals', (request, reply) => run(request, reply, false, async actor => {
    const query = parse(FinanceDebtProposalTargetSchema, request.query, reply)
    if (!query) return undefined
    const { ledgerId, documentId, documentKind } = query
    const where = { equals: documentId, path: ['intent', 'review', 'document', 'id'] }
    const registrations = [associationRemappingProposals(documentKind),
      ...(documentKind === 'invoice' ? [recordDisputeProposals, resolveDisputeProposals] : [])]
    const rows = (await Promise.all(registrations.map(service => service.list(deps.prisma, actor, where)))).flat()
    return z.array(FinanceDebtAdjustmentProposalSchema).parse(rows)
      .filter(row => row.review.ledgerId === ledgerId && row.review.document.kind === documentKind)
      .sort((a, b) => b.expiresAt.localeCompare(a.expiresAt)).slice(0, 25)
  }))
}
