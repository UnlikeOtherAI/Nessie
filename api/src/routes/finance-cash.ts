import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { UoaRosterIdentityError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { fileContentDisposition } from '@nessie/runtime'
import { FinanceCashDuplicateReceiptSchema, FinanceCashQuerySchema, FinanceCashRequestSchema, FinanceCashResultSchema,
  FinanceCashStatementInputSchema, FinanceCashStatementReviewSchema } from '@nessie/schemas/finance-cash'
import { sendApiError } from '../lib/api.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { canUseFinanceCashAction, readFinanceCash, saveFinanceCash } from '../services/finance-cash/service.js'
import { inspectBankSource } from '../services/finance-cash/bank-import.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { readCashReceiptMatches } from '../services/finance-cash/receipt-matching.js'
import { readCashReceipt, readCashReceiptOriginal } from '../services/finance-cash/receipts.js'
import { registerFinanceReportingRoutes } from './finance-reporting.js'
import { registerFinanceCashReportRoutes } from './finance-cash-reports.js'
import { registerFinancePayableRoutes } from './finance-payables.js'
import { readCashReportPayables } from '../services/finance-payables/service.js'
import type { RouteDeps } from './types.js'
import { registerFinanceCashClassificationRoutes } from './finance-cash-classification.js'
import { organizationPersonNames } from '../services/organization-person-names.js'

const base = '/api/finance/cash'
const empty = z.object({}).strict()
const receiptParams = z.object({ id: z.string().uuid() }).strict()
const historyQuery = z.object({ page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict()
const receiptReadAccess = [{ resourceType: 'finance_cash', action: 'view' }] as const
const bookScope = (tenant: { organizationId: string; teamId?: string | null }) =>
  ({ organizationId: tenant.organizationId, teamId: tenant.teamId! })
export function registerFinanceCashRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerFinanceReportingRoutes(app, deps)
  registerFinanceCashReportRoutes(app, deps, readCashReportPayables)
  registerFinancePayableRoutes(app, deps)
  registerFinanceCashClassificationRoutes(app, deps)
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    const query = parse(FinanceCashQuerySchema, request.query, reply)
    if (query) return readFinanceCash(deps.prisma, actor, query)
  }))
  app.post(base, { bodyLimit: 7 * 1024 * 1024 }, (request, reply) =>
    run(request, reply, true, async (actor, protect) => {
      if (!parse(empty, request.query, reply)) return
      const input = parse(FinanceCashRequestSchema, request.body, reply)
      if (!input) return
      try {
        return FinanceCashResultSchema.parse(await saveFinanceCash(deps.prisma, actor, input.key, input.command))
      } catch (error) {
        if (!(error instanceof FinanceCashError) || error.code !== 'duplicate_receipt' || !error.relatedReceiptId) {
          throw error
        }
        const receiptId = error.relatedReceiptId
        const details = await protect(receiptReadAccess, async () =>
          FinanceCashDuplicateReceiptSchema.parse({ ...bookScope(actor.tenant), receiptId }))
        const code = 'FINANCE_CASH_DUPLICATE_RECEIPT'
        return sendApiError(reply, 409, code, code, undefined, details)
      }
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
  app.get(base + '/receipt-matches/:source/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(receiptParams.extend({ source: z.enum(['receipt', 'entry']) }), request.params, reply)
    if (!params) return
    const query = parse(historyQuery, request.query, reply)
    if (!query) return
    return protect([...receiptReadAccess, { resourceType: 'finance_cash', action: 'link' }], async () =>
      readCashReceiptMatches(deps.prisma, bookScope(actor.tenant), params.source, params.id, query.page))
  }))
  app.get(base + '/receipts/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(receiptParams, request.params, reply)
    if (!params) return
    const query = parse(historyQuery, request.query, reply)
    if (!query) return
    return protect(receiptReadAccess, async () => {
      const scope = bookScope(actor.tenant)
      const [write, post, revoke, link] = await Promise.all([
        canUseFinanceCashAction(deps.prisma, actor, 'edit'), canUseFinanceCashAction(deps.prisma, actor, 'create'),
        canUseFinanceCashAction(deps.prisma, actor, 'revoke'), canUseFinanceCashAction(deps.prisma, actor, 'link'),
      ])
      const detail = await readCashReceipt(deps.prisma, scope, params.id, query.page, {
        write, post, void: revoke, link,
      })
      if (!deps.personDisplays) return detail
      const actorIds = [...new Set(detail.history.flatMap(event => event.actorId ? [event.actorId] : []))]
      try {
        const names = await organizationPersonNames(deps.prisma,
          { ...scope, uoaIdentity: actor.actionContext.uoaIdentity }, deps.personDisplays)(actorIds)
        return { ...detail, history: detail.history.map(event => {
          const actorName = event.actorId && names.get(event.actorId)
          return actorName ? { ...event, actorName } : event
        }) }
      } catch (error) {
        if (error instanceof UoaRosterIdentityError || error instanceof UoaRosterUnavailableError) return detail
        throw error
      }
    })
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
