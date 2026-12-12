import type { FastifyInstance } from 'fastify'
import { FinanceNativeIdSchema } from '@nessie/schemas'
import { z } from 'zod'
import { documentProposals } from '../services/finance-native-proposals/documents.js'
import { legalProposalServices } from '../services/finance-native-proposals/legal.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const query = z.object({ subjectId: FinanceNativeIdSchema, stage: z.enum([
  'invoicePrepare', 'creditPrepare', 'invoiceIssue', 'creditIssue',
]) }).strict()
const evidenceQuery = z.object({ documentId: FinanceNativeIdSchema, kind: z.enum(['invoice', 'credit']) }).strict()

export function registerFinanceDocumentProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const services = documentProposals()
  app.get('/api/v1/finance/native/document-proposals', (request, reply) => run(request, reply, false, async actor => {
    const input = parse(query, request.query, reply)
    if (!input) return undefined
    return services[input.stage].list(deps.prisma, actor, {
      path: ['intent', 'review', 'subjectId'], equals: input.subjectId.toLowerCase(),
    })
  }))
  app.get('/api/v1/finance/native/document-evidence-proposals', (request, reply) => run(request, reply, false, async actor => {
    const input = parse(evidenceQuery, request.query, reply)
    if (!input) return undefined
    const evidence = legalProposalServices(input.kind)
    const filter = { path: ['intent', 'review', 'target', 'documentId'], equals: input.documentId.toLowerCase() }
    const groups = await Promise.all(Object.values(evidence).map(service => service.list(deps.prisma, actor, filter)))
    return groups.flat()
  }))
}
