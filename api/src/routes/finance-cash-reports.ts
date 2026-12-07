import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fileContentDisposition } from '@nessie/runtime'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import {
  FinanceCashReportExportRequestSchema, FinanceCashReportQuerySchema,
} from '@nessie/schemas/finance-cash-reports'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import {
  cashExportDocument, freezeCashReport, readCashHome, readCashOverview, readCashReport, readFrozenCashReport,
} from '../services/finance-cash-reports/service.js'
import { cashExportCsv } from '../services/finance-cash-reports/csv.js'
import type { ReadCashReportPayables } from '../services/finance-cash-reports/sections.js'
import type { RouteDeps } from './types.js'

const path = '/api/finance/cash/reports'
const empty = z.object({}).strict()
const exportParams = z.object({ id: z.string().uuid(), format: z.enum(['csv', 'json']) }).strict()
const view = [{ resourceType: 'finance_cash', action: 'view' }] as const
const scope = (tenant: { organizationId: string; teamId?: string | null }) =>
  ({ organizationId: tenant.organizationId, teamId: tenant.teamId! })
export function registerFinanceCashReportRoutes(
  app: FastifyInstance, deps: RouteDeps, readPayables?: ReadCashReportPayables,
) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(path + '/home', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    return protect(view, () => readCashHome(deps.prisma, scope(actor.tenant)))
  }))
  app.get(path + '/overview', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    return protect(view, () => readCashOverview(deps.prisma, scope(actor.tenant)))
  }))
  app.get(path, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const query = parse(FinanceCashReportQuerySchema, request.query, reply)
    if (!query) return
    const { page, flow, sourceCurrency, ...period } = query
    return protect(view, () =>
      readCashReport(deps.prisma, actor, scope(actor.tenant), period, { page, flow, sourceCurrency }))
  }))
  app.post(path + '/exports', (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceCashReportExportRequestSchema, request.body, reply)
    if (!input) return
    const saved = await freezeCashReport(deps.prisma, actor, input.key, input.command, readPayables)
    return FinanceCashResultSchema.parse(saved)
  }))
  app.get(path + '/exports/:id/:format', (request, reply) => run(request, reply, false, async (actor, protect) => {
    if (!parse(empty, request.query, reply)) return
    const params = parse(exportParams, request.params, reply)
    if (!params) return
    const snapshot = await protect(view,
      () => readFrozenCashReport(deps.prisma, scope(actor.tenant), actor, params.id))
    const filename = 'cash-report-' + snapshot.period.since + '--' + snapshot.period.until + '.' + params.format
    const content = params.format === 'csv'
      ? cashExportCsv(snapshot) : JSON.stringify(cashExportDocument(snapshot), null, 2)
    reply.type(params.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8')
      .header('Content-Disposition', fileContentDisposition('attachment', filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
    return reply.send(Buffer.from(content))
  }))
}
