import type { FastifyInstance } from 'fastify'
import { fileContentDisposition } from '@nessie/runtime'
import {
  FinanceLedgerActivityQuerySchema, FinanceLedgerPinnedStatementQuerySchema, FinanceLedgerStatementQuerySchema,
} from '@nessie/schemas/finance-general-ledger-statements'
import { z } from 'zod'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { financeLedgerStatementFile } from '../services/finance-general-ledger-statements/export.js'
import { readFinanceLedgerActivity, readFinanceLedgerStatement } from '../services/finance-general-ledger-statements/statement.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { financeBookScope, readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const path = '/api/v1/finance/general-ledger/reports'
const view = [{ resourceType: 'finance_cash', action: 'view' }] as const
const accountParams = z.object({ id: z.string().uuid() }).strict()
const exportParams = z.object({ format: z.enum(['csv', 'json']) }).strict()
const options = { isolationLevel: 'RepeatableRead', timeout: 30000 } as const

export function registerFinanceGeneralLedgerStatementRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(path, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinanceLedgerStatementQuerySchema, raw, reply)
    if (!query) return
    return protect(view, () => deps.prisma.$transaction(async tx => ({
      statement: await readFinanceLedgerStatement(tx, await financeBookScope(tx, actor.tenant, entityRef), query),
    }), options))
  }))
  app.get(path + '/accounts/:id', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(accountParams, request.params, reply)
    if (!params) return
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinanceLedgerActivityQuerySchema, raw, reply)
    if (!query) return
    return protect(view, () => deps.prisma.$transaction(async tx =>
      readFinanceLedgerActivity(tx, await financeBookScope(tx, actor.tenant, entityRef), params.id, query), options))
  }))
  app.get(path + '/exports/:format', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const params = parse(exportParams, request.params, reply)
    if (!params) return
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinanceLedgerPinnedStatementQuerySchema, raw, reply)
    if (!query) return
    const file = await protect(view, async () => {
      const report = await deps.prisma.$transaction(async tx =>
        readFinanceLedgerStatement(tx, await financeBookScope(tx, actor.tenant, entityRef), query), options)
      if (!report) throw new FinanceCashError('not_found')
      return financeLedgerStatementFile(report, params.format)
    })
    return reply
      .type(file.mime + '; charset=utf-8')
      .header('Content-Disposition', fileContentDisposition('attachment', file.filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Referrer-Policy', 'no-referrer')
      .send(Buffer.from(file.content))
  }))
}
