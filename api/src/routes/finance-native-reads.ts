import { readFinanceReceivablesWindow } from '../services/finance-native-read/schedule-window.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FINANCE_NATIVE_API_BASE as Base, FinanceNativeTransportSnapshotSchema,
  FinanceNativeTransportInventoryQuerySchema, FinanceNativeTransportEventsQuerySchema,
  FinanceNativeTransportCapacityQuerySchema, FinanceNativeTransportBalancesQuerySchema,
  FinanceNativeTransportCapacitiesQuerySchema, FinanceNativeTransportDocumentsSchema,
  FinanceNativeTransportDocumentSchema, FinanceNativeTransportEventsSchema,
  FinanceNativeTransportBalanceSchema, FinanceNativeTransportBalancesSchema,
  FinanceNativeTransportCapacitySchema, FinanceNativeTransportCapacitiesSchema,
  FinanceNativeTransportSettlementsSchema, FinanceNativeTransportSettlementSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeSettlementInventoryQuerySchema } from '@nessie/schemas/finance-native-settlement'
import type { FinanceNativeRequirement } from '../services/finance-native-access.js'
import type { FinanceNativeTransportServices,
  FinanceNativeTransportSettlementReaders } from '../services/finance-native-transport/services.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse,
  financeNativeTransportOutput as output, FinanceNativeTransportUnavailable } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const Empty = z.object({}).strict()
const DocumentParams = z.object({ documentId: z.string().uuid() }).strict()
const financial: readonly FinanceNativeRequirement[] = [
  { resourceType: 'finance_invoice', action: 'view' }, { resourceType: 'finance_credit', action: 'view' },
  { resourceType: 'finance_settlement', action: 'view' },
]
export const registerFinanceNativeReadRoutes = (app: FastifyInstance, deps: RouteDeps,
  readers: FinanceNativeTransportServices['readers'], settlements?: FinanceNativeTransportSettlementReaders) => {
  const boundary = createFinanceNativeRouteBoundary(deps)
  for (const kind of ['invoice', 'credit'] as const) {
    const resourceType = kind === 'invoice' ? 'finance_invoice' : 'finance_credit'
    const path = Base + (kind === 'invoice' ? '/invoices' : '/credits')
    app.post(path + '/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
      if (!parse(Empty, request.query, reply)) return undefined
      const query = parse(FinanceNativeTransportInventoryQuerySchema, request.body, reply)
      if (!query) return undefined
      return protect([{ resourceType, action: 'view' }], async () => output(FinanceNativeTransportDocumentsSchema,
        await readers.listDocuments(actor, { ...query, kind })))
    }))
    app.get(path + '/:documentId', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
      const params = parse(DocumentParams, request.params, reply)
      const snapshot = parse(FinanceNativeTransportSnapshotSchema, request.query, reply)
      if (!params || !snapshot) return undefined
      return protect([{ resourceType, action: 'view' }], async () => output(FinanceNativeTransportDocumentSchema,
        await readers.getDocument(actor, { snapshot, kind, ...params })))
    }))
  }
  app.get(Base + '/invoices/:documentId/balance', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const params = parse(DocumentParams, request.params, reply)
    const snapshot = parse(FinanceNativeTransportSnapshotSchema, request.query, reply)
    if (!params || !snapshot) return undefined
    return protect(financial, async () => output(FinanceNativeTransportBalanceSchema,
      await readers.getInvoiceBalance(actor, { snapshot, invoiceId: params.documentId })))
  }))
  app.post(Base + '/invoices/balances/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const query = parse(FinanceNativeTransportBalancesQuerySchema, request.body, reply)
    if (!query) return undefined
    return protect(financial, async () => output(FinanceNativeTransportBalancesSchema,
      await readers.getInvoiceBalances(actor, query)))
  }))
  app.post(Base + '/events/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const query = parse(FinanceNativeTransportEventsQuerySchema, request.body, reply)
    if (!query) return undefined
    return protect([{ resourceType: 'finance_issuer', action: 'view' }, ...financial], async () =>
      output(FinanceNativeTransportEventsSchema, await readers.listEvents(actor, query)))
  }))
  app.post(Base + '/schedule/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const input = FinanceNativeTransportInventoryQuerySchema.pick({ snapshot: true, filter: true })
    const query = parse(input, request.body, reply)
    if (!query) return undefined
    const start = query.snapshot.knownThrough
    if (!start || start !== query.snapshot.effectiveThrough) throw new FinanceNativeTransportUnavailable()
    return protect([{ resourceType: 'finance_issuer', action: 'view' }, ...financial,
      { resourceType: 'finance_forecast', action: 'view' }],
    () => readFinanceReceivablesWindow(readers, actor, query, start))
  }))
  app.post(Base + '/allocations/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const query = parse(FinanceNativeTransportCapacityQuerySchema, request.body, reply)
    if (!query) return undefined
    return protect(financial, async () => output(FinanceNativeTransportCapacitySchema,
      await readers.getSourceCapacity(actor, query)))
  }))
  app.post(Base + '/allocations/batch-query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const query = parse(FinanceNativeTransportCapacitiesQuerySchema, request.body, reply)
    if (!query) return undefined
    return protect(financial, async () => output(FinanceNativeTransportCapacitiesSchema,
      await readers.getSourceCapacities(actor, query)))
  }))
  app.post(Base + '/settlements/query', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const query = parse(FinanceNativeSettlementInventoryQuerySchema, request.body, reply)
    if (!query) return undefined
    return protect([{ resourceType: 'finance_settlement', action: 'view' }], async () => {
      if (!settlements) throw new FinanceNativeTransportUnavailable()
      return output(FinanceNativeTransportSettlementsSchema, await settlements.listSettlements(actor, query))
    })
  }))
  app.get(Base + '/settlements/:settlementId', (request, reply) =>
    boundary(request, reply, false, async (actor, protect) => {
    const params = parse(z.object({ settlementId: z.string().uuid() }).strict(), request.params, reply)
    const snapshot = parse(FinanceNativeTransportSnapshotSchema, request.query, reply)
    if (!params || !snapshot) return undefined
    return protect([{ resourceType: 'finance_settlement', action: 'view' }], async () => {
      if (!settlements) throw new FinanceNativeTransportUnavailable()
      return output(FinanceNativeTransportSettlementSchema,
        await settlements.getSettlement(actor, { snapshot, ...params }))
    })
  }))
}
