import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fileContentDisposition } from '@nessie/runtime'
import { FinanceCashQuerySchema, FinanceCashRequestSchema, FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { canUseFinanceCashAction, readFinanceCash, saveFinanceCash } from '../services/finance-cash/service.js'
import { readCashReceipt, readCashReceiptOriginal } from '../services/finance-cash/receipts.js'
import type { RouteDeps } from './types.js'

const base = '/api/finance/cash'
const empty = z.object({}).strict()
const receiptParams = z.object({ id: z.string().uuid() }).strict()
const historyQuery = z.object({ page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict()
const receiptReadAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const bookScope = (tenant: { organizationId: string; teamId?: string | null }) =>
  ({ organizationId: tenant.organizationId, teamId: tenant.teamId! })
export function registerFinanceCashRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    const query = parse(FinanceCashQuerySchema, request.query, reply)
    if (query) return readFinanceCash(deps.prisma, actor, query)
  }))
  app.post(base, { bodyLimit: 7 * 1024 * 1024 }, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceCashRequestSchema, request.body, reply)
    if (input) return FinanceCashResultSchema.parse(await saveFinanceCash(deps.prisma, actor, input.key, input.command))
  }))
  app.get(base + '/receipts/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(receiptParams, request.params, reply)
    if (!params) return
    const query = parse(historyQuery, request.query, reply)
    if (!query) return
    return protect(receiptReadAccess, async () => readCashReceipt(deps.prisma, bookScope(actor.tenant), params.id,
      query.page, await canUseFinanceCashAction(deps.prisma, actor, 'create')))
  }))
  app.get(base + '/receipts/:id/original', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    const params = parse(receiptParams, request.params, reply)
    if (!params) return
    const file = await protect(receiptReadAccess,
      async () => readCashReceiptOriginal(deps.prisma, bookScope(actor.tenant), params.id))
    const filename = Buffer.from(file.filename, 'utf8').toString('utf8')
    reply.type(file.mime).header('Content-Disposition', fileContentDisposition('attachment', filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
    return reply.send(Buffer.from(file.original))
  }))
}
