import type { FastifyInstance } from 'fastify'
import { FINANCE_NATIVE_API_BASE } from '@nessie/schemas/finance-native-transport'
import { FinanceMailSelectionSchema, FinanceMailSendSchema, FinanceMailStatusSchema } from
  '@nessie/schemas/finance-native-legal'
import type { FinanceNativeMailDelivery } from '../services/finance-native-delivery/service.js'
import { financeMailProposal } from '../services/finance-native-proposals/mail.js'
import { createFinanceNativeRouteBoundary, financeNativeTransportOutput as output,
  parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

/** Only current humans can review and send the exact preparation. A status read never dispatches or writes evidence. */
export function registerFinanceNativeDeliveryRoutes(app: FastifyInstance, deps: RouteDeps,
  mail: () => FinanceNativeMailDelivery) {
  const boundary = createFinanceNativeRouteBoundary(deps)
  const path = FINANCE_NATIVE_API_BASE + '/preparations/:documentId/email'
  const paramsSchema = FinanceMailSelectionSchema.pick({ documentId: true })
  const querySchema = FinanceMailSelectionSchema.omit({ documentId: true })
  const recordSchema = FinanceMailSelectionSchema.pick({ artifactId: true })
  app.get(path + '/proposals', (request, reply) => boundary(request, reply, false, async actor => {
    const params = parse(paramsSchema, request.params, reply)
    const query = parse(querySchema.pick({ documentKind: true }), request.query, reply)
    if (!params || !query) return undefined
    return financeMailProposal(query.documentKind).list(deps.prisma, actor, {
      path: ['intent', 'command', 'selection', 'documentId'], equals: params.documentId,
    })
  }))
  app.get(path, (request, reply) => boundary(request, reply, false, async actor => {
    const params = parse(paramsSchema, request.params, reply), query = parse(querySchema, request.query, reply)
    if (!params || !query) return undefined
    return output(FinanceMailStatusSchema, await mail().read(actor, { ...params, ...query }))
  }))
  app.post(path, (request, reply) => boundary(request, reply, true, async actor => {
    const params = parse(paramsSchema, request.params, reply), query = parse(querySchema, request.query, reply)
    const body = parse(FinanceMailSendSchema, request.body, reply)
    if (!params || !query || !body) return undefined
    const selection = { ...query, ...params }
    await mail().send(actor, selection, body)
    return output(FinanceMailStatusSchema, await mail().read(actor, selection))
  }))
  app.post(path + '/record', (request, reply) => boundary(request, reply, true, async actor => {
    const params = parse(paramsSchema, request.params, reply)
    const query = parse(querySchema.omit({ artifactId: true }), request.query, reply)
    const body = parse(recordSchema, request.body, reply)
    if (!params || !query || !body) return undefined
    const selection = { ...query, ...params, ...body }
    await mail().record(actor, selection)
    return output(FinanceMailStatusSchema, await mail().read(actor, selection))
  }))
}
