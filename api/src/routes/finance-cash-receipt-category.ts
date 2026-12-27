import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceReceiptOriginalSchema } from '@nessie/schemas/finance-cash'
import { scanCashReceipt } from '../services/finance-cash/receipt-scan.js'
import { FinanceCashReceiptSuggestionRequestSchema } from '@nessie/schemas/finance-cash-receipt-category'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readCashReceiptCategory, suggestCashReceiptCategory,
  type ReceiptSuggestionDeps } from '../services/finance-cash/receipt-suggestion.js'
import { readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const base = '/api/v1/finance/cash/receipts/:id'
const empty = z.object({}).strict()
const params = z.object({ id: z.string().uuid() }).strict()

export const receiptSuggestionDeps = (deps: RouteDeps, logger: ReceiptSuggestionDeps['logger']): ReceiptSuggestionDeps =>
  ({ prisma: deps.prisma, config: deps.config.model, fileService: deps.fileService,
    ledgerIdentity: deps.ledgerIdentity ?? null, logger })

export function registerFinanceReceiptCategoryRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const view = [{ resourceType: 'finance_cash', action: 'view' }] as const

  app.post('/api/v1/finance/cash/receipts/scan', { bodyLimit: 14 * 1024 * 1024 }, (request, reply) =>
    run(request, reply, true, async actor => {
      if (!parse(empty, readFinanceEntityQuery(request).query, reply)) return
      const input = parse(FinanceReceiptOriginalSchema, request.body, reply)
      if (input) return scanCashReceipt(receiptSuggestionDeps(deps, request.log), actor, input)
    }))

  app.get(base + '/category', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const input = parse(params, request.params, reply)
    if (input) return protect(view, () =>
      readCashReceiptCategory(receiptSuggestionDeps(deps, request.log), actor, input.id, true, { entityId: entityRef }))
  }))
  app.post(base + '/category-suggestion', (request, reply) => run(request, reply, true, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const input = parse(params, request.params, reply)
    if (!input) return
    const body = parse(FinanceCashReceiptSuggestionRequestSchema, request.body, reply)
    if (!body) return
    return protect([...view, { resourceType: 'finance_cash', action: 'edit' }], async () => {
      const models = receiptSuggestionDeps(deps, request.log)
      await suggestCashReceiptCategory(models, actor, input.id, body.retry, body.allowImageProcessing === true,
        { entityId: entityRef })
      return readCashReceiptCategory(models, actor, input.id, true, { entityId: entityRef })
    })
  }))
}
