import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { fileContentDisposition } from '@nessie/runtime'
import { FinanceCashResultSchema } from '@nessie/schemas/finance-cash'
import {
  accountantMonth, accountantPackageFilename, effectiveAccountantModels,
  FinanceCashReportExportRequestSchema, FinanceCashReportQuerySchema,
} from '@nessie/schemas/finance-cash-reports'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import {
  cashExportDocument, freezeCashReport, readCashHome, readCashOverview, readCashReport, readFrozenCashReport,
} from '../services/finance-cash-reports/service.js'
import { cashExportCsv } from '../services/finance-cash-reports/csv.js'
import type { ReadCashReportPayables } from '../services/finance-cash-reports/sections.js'
import { readMonthEndChecklist } from '../services/finance-accountant-package/checklist.js'
import { financeClientServiceFor } from './finance-clients.js'
import { linkPeriodEvidence } from '../services/finance-accountant-package/period-evidence.js'
import { sendAccountantArchive } from './finance-accountant-archive.js'
import { payrollRules } from '../services/finance-payroll/access.js'
import { prepareEmployeeAccess } from '../services/finance-employee/access.js'
import { downloadAccountantPackage } from '../services/finance-accountant-package/service.js'
import { sendApiError } from '../lib/api.js'
import {
  financeBookScope,
  FinanceEntityError,
  readFinanceEntityQuery,
} from '../services/finance-entities/scope.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import type { RouteDeps } from './types.js'

const path = '/api/v1/finance/cash/reports'
const empty = z.object({}).strict()
const exportParams = z.object({ id: z.string().uuid(), format: z.enum(['csv', 'json']) }).strict()
const view = [{ resourceType: 'finance_cash', action: 'view' }] as const
export function registerFinanceCashReportRoutes(
  app: FastifyInstance, deps: RouteDeps, readPayables?: ReadCashReportPayables,
) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(path + '/home', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    return protect(view, async () =>
      readCashHome(deps.prisma, await financeBookScope(deps.prisma, actor.tenant, entityRef)))
  }))
  app.get(path + '/overview', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    return protect(view, async () =>
      readCashOverview(deps.prisma, await financeBookScope(deps.prisma, actor.tenant, entityRef)))
  }))
  app.get(path, (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    const query = parse(FinanceCashReportQuerySchema, raw, reply)
    if (!query) return
    const { page, flow, sourceCurrency, ...period } = query
    return protect(view, async () =>
      readCashReport(deps.prisma, actor, await financeBookScope(deps.prisma, actor.tenant, entityRef),
        period, { page, flow, sourceCurrency }))
  }))
  app.get(path + '/month-end/:month', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readFinanceEntityQuery(request)
    if (!parse(empty, rawQuery, reply)) return
    const params = parse(z.object({ month: accountantMonth }).strict(), request.params, reply)
    if (!params) return
    try {
      return await protect(view, () => readMonthEndChecklist(
        deps.prisma, actor, params.month, entityRef ? { entityId: entityRef } : undefined,
      ))
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      throw error
    }
  }))
  app.post(path + '/month-end/:month/evidence', (request, reply) => run(request, reply, true, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readFinanceEntityQuery(request)
    if (!parse(empty, rawQuery, reply)) return
    const params = parse(z.object({ month: accountantMonth }).strict(), request.params, reply)
    if (!params) return
    const body = parse(z.object({ attachmentId: z.string().uuid(), ticketId: z.string().uuid() }).strict(),
      request.body, reply)
    if (!body) return
    const files = deps.fileService
    if (!files) throw new FinanceCashError('not_found')
    try {
      return await protect([...view, { resourceType: 'finance_cash', action: 'create' }], () =>
        linkPeriodEvidence(
          deps.prisma, files, actor, params.month, body.attachmentId, body.ticketId,
          entityRef ? { entityId: entityRef } : undefined,
        ))
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      throw error
    }
  }))
  app.get(path + '/accountant-packages/:model/:month', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rawQuery } = readFinanceEntityQuery(request)
    const query = parse(z.object({ payroll: z.literal('include').optional() }).strict(), rawQuery, reply)
    if (!query) return
    const params = parse(z.object({ model: z.string().max(80), month: accountantMonth }).strict(),
      request.params, reply)
    if (!params) return
    const model = effectiveAccountantModels(params.month).find(item => item.id === params.model)
    if (!model) throw new FinanceCashError('not_found')
    const payroll = query.payroll === 'include'
    const requirements = [...view, { resourceType: 'finance_cash', action: 'create' } as const,
      ...(payroll ? [payrollRules.runView, payrollRules.runExport] : [])]
    try {
      return await sendAccountantArchive(reply, request.signal, accountantPackageFilename(model, params.month),
        work => protect(requirements, work), add =>
          downloadAccountantPackage(deps.prisma, actor, deps.fileService, model, params.month,
            () => financeClientServiceFor(deps), add,
            payroll ? () => prepareEmployeeAccess(request, actor) : undefined,
            entityRef ? { entityId: entityRef } : undefined))
    } catch (error) {
      if (error instanceof FinanceEntityError && error.code === 'not_found') {
        return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
      }
      throw error
    }
  }))
  app.post(path + '/exports', (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const input = parse(FinanceCashReportExportRequestSchema, request.body, reply)
    if (!input) return
    const saved = await freezeCashReport(deps.prisma, actor, input.key, input.command, readPayables,
      { entityId: entityRef })
    return FinanceCashResultSchema.parse(saved)
  }))
  app.get(path + '/exports/:id/:format', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const params = parse(exportParams, request.params, reply)
    if (!params) return
    const snapshot = await protect(view,
      async () => readFrozenCashReport(deps.prisma,
        await financeBookScope(deps.prisma, actor.tenant, entityRef), actor, params.id))
    const filename = 'cash-report-' + snapshot.period.since + '--' + snapshot.period.until + '.' + params.format
    const content = params.format === 'csv'
      ? cashExportCsv(snapshot) : JSON.stringify(cashExportDocument(snapshot), null, 2)
    reply.type(params.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8')
      .header('Content-Disposition', fileContentDisposition('attachment', filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
    return reply.send(Buffer.from(content))
  }))
}
