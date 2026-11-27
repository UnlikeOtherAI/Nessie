import type { FastifyInstance } from 'fastify'
import { fileContentDisposition } from '@nessie/runtime'
import {
  FinanceLedgerActivityQuerySchema, FinanceLedgerActivitySchema, FinanceLedgerStatementQuerySchema,
} from '@nessie/schemas/finance-general-ledger-statements'
import { z } from 'zod'
import { cashAmount, cashDate, dayString, FinanceCashError } from '../services/finance-cash/values.js'
import { financeLedgerStatementCsv } from '../services/finance-general-ledger-statements/export.js'
import { readFinanceLedgerStatement } from '../services/finance-general-ledger-statements/statement.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const path = '/api/finance/general-ledger/reports'
const view = [{ resourceType: 'finance_cash', action: 'view' }] as const
const accountParams = z.object({ id: z.string().uuid() }).strict()
const exportParams = z.object({ format: z.enum(['csv', 'json']) }).strict()
const pinnedQuery = FinanceLedgerStatementQuerySchema.refine(value => value.bookId !== undefined)
const options = { isolationLevel: 'RepeatableRead', timeout: 30000 } as const
const scope = (tenant: { organizationId: string; teamId?: string | null }) =>
  ({ organizationId: tenant.organizationId, teamId: tenant.teamId! })

export function registerFinanceGeneralLedgerStatementRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(path, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const query = parse(FinanceLedgerStatementQuerySchema, request.query, reply)
    if (!query) return
    return protect(view, () => deps.prisma.$transaction(async tx => ({
      statement: await readFinanceLedgerStatement(tx, scope(actor.tenant), query),
    }), options))
  }))
  app.get(path + '/accounts/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(accountParams, request.params, reply)
    if (!params) return
    const query = parse(FinanceLedgerActivityQuerySchema, request.query, reply)
    if (!query) return
    const { from, until, bookId, throughSequence, page, mode } = query
    const pageSize = 25
    return protect(view, () => deps.prisma.$transaction(async tx => {
      const report = await readFinanceLedgerStatement(tx, scope(actor.tenant), query)
      const account = report?.accounts.find(item => item.id === params.id)
      if (!report || !account) throw new FinanceCashError('not_found')
      const effectiveOn = mode === 'prior' ? { lt: cashDate(from) }
        : { lte: cashDate(until), ...(mode === 'period' && { gte: cashDate(from) }) }
      const lines = await tx.financeGeneralLedgerLine.findMany({
        where: { bookId, accountId: account.id,
          operation: { sequence: { lte: BigInt(throughSequence) }, effectiveOn } },
        orderBy: [{ operation: { sequence: 'desc' } }, { position: 'asc' }],
        skip: (page - 1) * pageSize, take: pageSize + 1,
        select: { position: true, side: true, amount: true,
          operation: { select: { id: true, memo: true, sequence: true, effectiveOn: true, reversesId: true } } },
      })
      return FinanceLedgerActivitySchema.parse({
        ...scope(actor.tenant), bookId, throughSequence, from, until, currency: report.currency, account, mode, page,
        hasNext: lines.length > pageSize,
        entries: lines.slice(0, pageSize).map(({ position, side, amount, operation }) => ({
          id: operation.id + ':' + position, side, amount: cashAmount(report.currency, amount),
          journalId: operation.id, memo: operation.memo ?? '',
          sequence: operation.sequence.toString(), date: dayString(operation.effectiveOn!),
          reversesId: operation.reversesId,
        })),
      })
    }, options))
  }))
  app.get(path + '/exports/:format', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(exportParams, request.params, reply)
    if (!params) return
    const query = parse(pinnedQuery, request.query, reply)
    if (!query) return
    const data = await protect(view, async () => {
      const report = await deps.prisma.$transaction(tx =>
        readFinanceLedgerStatement(tx, scope(actor.tenant), query), options)
      if (!report) throw new FinanceCashError('not_found')
      return Buffer.from(params.format === 'csv' ? financeLedgerStatementCsv(report) : JSON.stringify(report, null, 2))
    })
    const name = 'accounting-statements-' + query.from + '--' + query.until
      + '-seq-' + query.throughSequence + '.' + params.format
    return reply
      .type(params.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8')
      .header('Content-Disposition', fileContentDisposition('attachment', name))
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Referrer-Policy', 'no-referrer')
      .send(data)
  }))
}
