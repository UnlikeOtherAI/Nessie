import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FinanceCashReceiptSuggestionRequestSchema } from '@nessie/schemas/finance-cash-receipt-category'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { canUseFinanceCashAction } from '../services/finance-cash/service.js'
import { readCashReceiptCategory, suggestCashReceiptCategory } from '../services/finance-cash/receipt-suggestion.js'
import type { RouteDeps } from './types.js'

const base = '/api/finance/cash/receipts/:id'
const empty = z.object({}).strict()
const params = z.object({ id: z.string().uuid() }).strict()

export function registerFinanceReceiptCategoryRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const models = (request: FastifyRequest) => ({ prisma: deps.prisma, config: deps.config.model,
    fileService: deps.fileService, ledgerIdentity: deps.ledgerIdentity ?? null, logger: request.log })
  const category = async (request: FastifyRequest, actor: AuthorizedActionContext, receiptId: string) =>
    readCashReceiptCategory(models(request),
      { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }, receiptId,
      await canUseFinanceCashAction(deps.prisma, actor, 'create'))
  const view = [{ resourceType: 'finance_cash', action: 'view' }] as const

  app.get(base + '/category', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(params, request.params, reply)
    if (input) return protect(view, () => category(request, actor, input.id))
  }))
  app.post(base + '/category-suggestion', (request, reply) => run(request, reply, true, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(params, request.params, reply)
    if (!input) return
    const body = parse(FinanceCashReceiptSuggestionRequestSchema, request.body, reply)
    if (!body) return
    return protect(view, async () => {
      await suggestCashReceiptCategory(models(request), actor, input.id, body.retry)
      return category(request, actor, input.id)
    })
  }))
}
