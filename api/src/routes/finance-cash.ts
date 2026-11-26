import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashQuerySchema, FinanceCashRequestSchema, FinanceCashResultSchema,
  FinanceCashStatementInputSchema, FinanceCashStatementReviewSchema } from '@nessie/schemas/finance-cash'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readFinanceCash, saveFinanceCash } from '../services/finance-cash/service.js'
import { inspectBankSource } from '../services/finance-cash/bank-import.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import type { RouteDeps } from './types.js'

const base = '/api/finance/cash'
const empty = z.object({}).strict()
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
  app.post(base + '/statements/review', { bodyLimit: 1024 * 1024 }, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      if (!parse(empty, request.query, reply)) return
      const input = parse(FinanceCashStatementInputSchema, request.body, reply)
      if (!input) return
      const organizationId = actor.tenant.organizationId
      const teamId = actor.tenant.teamId!
      return protect([
        { resourceType: 'finance_cash', action: 'view' },
        { resourceType: 'finance_cash', action: 'link' },
      ], async () => {
        return deps.prisma.$transaction(async tx => {
          const book = await tx.financeCashBook.findUnique({
            where: { organizationId_teamId: { organizationId, teamId } }, select: { id: true },
          })
          if (!book) throw new FinanceCashError('not_found')
          const { review } = await inspectBankSource(tx, book.id, input)
          return FinanceCashStatementReviewSchema.parse({ organizationId, teamId, ...review })
        }, { isolationLevel: 'RepeatableRead' })
      })
    }))
  app.get(base + '/statements/:id/original', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    const params = parse(z.object({ id: z.string().uuid() }).strict(), request.params, reply)
    if (!params) return
    const file = await protect([{ resourceType: 'finance_cash', action: 'view' }], async () => {
      const result = await deps.prisma.financeCashStatement.findFirst({ where: { id: params.id,
        account: { book: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! } } },
        select: { filename: true, original: true } })
      if (!result?.filename) throw new FinanceCashError('not_found')
      return { filename: result.filename, original: result.original }
    })
    reply.type('text/csv; charset=utf-8').header('Content-Disposition', "attachment; filename*=UTF-8''" +
      encodeURIComponent(file.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)))
    return reply.send(Buffer.from(file.original))
  }))
  app.get(base + '/receipts/:id/original', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    const params = parse(z.object({ id: z.string().uuid() }).strict(), request.params, reply)
    if (!params) return
    const file = await protect([{ resourceType: 'finance_cash', action: 'view' }], async () => {
      const result = await deps.prisma.financeCashReceipt.findFirst({ where: { id: params.id,
        book: { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! } },
        select: { filename: true, mime: true, original: true } })
      if (!result) throw new FinanceCashError('not_found')
      return result
    })
    reply.type(file.mime).header('Content-Disposition', "attachment; filename*=UTF-8''" +
      encodeURIComponent(file.filename).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)))
    return reply.send(Buffer.from(file.original))
  }))
}
