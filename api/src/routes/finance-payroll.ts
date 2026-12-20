import { prepareEmployeeAccess } from '../services/finance-employee/access.js'
import { registerPayrollTimeRoutes } from './finance-payroll-time.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { PAYROLL_REPORTING_TIMEZONE_HEADER, payrollPayslipFileName,
  PayrollRequestSchema } from '@nessie/schemas/finance-payroll-records'
import { PayrollSetupRequestSchema } from '@nessie/schemas/finance-payroll-setup'
import { readPayrollSetup, savePayrollSetup } from '../services/payroll-setup/settings.js'
import { savePayroll } from '../services/finance-payroll/command.js'
import { payrollAccess, payrollHome, payrollPeriod, readPayslip } from '../services/finance-payroll/read.js'
import { readablePayslip } from '../services/finance-payroll/payslip-view.js'
import { readDatedTermsImpact, readTermImpact } from '../services/finance-payroll/terms.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { registerPayrollCalculationRoutes } from './finance-payroll-calculation.js'
import { registerPayrollImport } from './payroll-import.js'
import { accountantMonth } from '@nessie/schemas/finance-cash-reports'
import { payrollRules } from '../services/finance-payroll/access.js'
import { stagePayrollPapers } from '../services/finance-accountant-package/payroll.js'
import { sendAccountantArchive } from './finance-accountant-archive.js'
import { sendApiError } from '../lib/api.js'
import {
  FinanceEntityError,
  extractFinanceEntityQuery,
  readFinanceEntityRef,
} from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const readQueryAndEntity = (request: {
  query?: unknown
  headers: Record<string, string | string[] | undefined>
}) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  return { entityRef: entityRef ?? readFinanceEntityRef(request), query: rest }
}

const entityNotFound = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
  if (error instanceof FinanceEntityError && error.code === 'not_found') {
    return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
  }
  throw error
}

export function registerPayrollRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerPayrollCalculationRoutes(app, deps)
  registerPayrollImport(app, deps)
  registerPayrollTimeRoutes(app, deps)
  const run = createFinanceNativeRouteBoundary(deps)
  const base = '/api/v1/finance/payroll'
  const empty = z.object({}).strict(), params = z.object({ id: z.string().uuid() }).strict()
  for (const kind of ['periods', 'months'] as const) {
    app.get(base + '/' + kind + '/:id/working-papers', (request, reply) =>
      run(request, reply, false, async (actor, protect) => {
      const schema = z.object({ id: kind === 'periods' ? z.string().uuid() : accountantMonth }).strict()
      const path = parse(schema, request.params, reply)
      const { entityRef, query: rawQuery } = readQueryAndEntity(request)
      if (!path || !parse(empty, rawQuery, reply)) return
      const selection = kind === 'periods' ? { runId: path.id } : { month: path.id }
      const requirements = [payrollRules.runView, payrollRules.runExport]
      const entity = entityRef ? { entityId: entityRef } : undefined
      try {
        return await sendAccountantArchive(reply, request.signal, 'payroll-' + path.id + '.zip',
          work => protect(requirements, work), async add => {
            const papers = await stagePayrollPapers(deps.prisma, actor, selection,
              () => prepareEmployeeAccess(request, actor), add, entity)
            return papers.recheck
          })
      } catch (error) { return entityNotFound(reply, error) }
    }))
  }
  app.get(base + '/periods/:id/working-paper.csv', (request, reply) =>
    run(request, reply, false, async (actor, protect) => {
    const path = parse(params, request.params, reply)
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!path || !parse(empty, rawQuery, reply)) return
    const entity = entityRef ? { entityId: entityRef } : undefined
    try {
      const papers = await protect([payrollRules.runView, payrollRules.runExport], () =>
        stagePayrollPapers(deps.prisma, actor, { runId: path.id },
          () => prepareEmployeeAccess(request, actor), undefined, entity))
      await papers.recheck()
      return reply.type('text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="payroll-' + path.id + '.csv"').send(papers.csv!)
    } catch (error) { return entityNotFound(reply, error) }
  }))
  app.get(base + '/setup', (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    try {
      return await readPayrollSetup(deps.prisma, actor, entityRef ? { entityId: entityRef } : undefined)
    } catch (error) { return entityNotFound(reply, error) }
  }))
  app.post(base + '/setup', (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    const input = parse(PayrollSetupRequestSchema, request.body, reply)
    if (!input) return
    try {
      return await savePayrollSetup(
        deps.prisma, actor, input.key, input.command, entityRef ? { entityId: entityRef } : undefined,
      )
    } catch (error) { return entityNotFound(reply, error) }
  }))
  app.get(base + '/access', (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    try {
      return await payrollAccess(deps.prisma, actor, entityRef ? { entityId: entityRef } : undefined)
    } catch (error) { return entityNotFound(reply, error) }
  }))
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    try {
      return await payrollHome(deps.prisma, actor, entityRef ? { entityId: entityRef } : undefined)
    } catch (error) { return entityNotFound(reply, error) }
  }))
  app.post(base + '/commands', (request, reply) => run(request, reply, true, async actor => {
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!parse(empty, rawQuery, reply)) return
    const body = parse(PayrollRequestSchema, request.body, reply)
    if (!body) return
    try {
      return await savePayroll(
        deps.prisma,
        actor,
        body,
        deps.uoaAssuranceResolver,
        entityRef ? { entityId: entityRef } : undefined,
      )
    } catch (error) { return entityNotFound(reply, error) }
  }))
  const dateQuery = z.object({ effectiveOn: z.string().date() }).strict()
  app.get(base + '/people/:id/terms/impact', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(params, request.params, reply)
    const { query: rawQuery } = readQueryAndEntity(request)
    const query = parse(dateQuery, rawQuery, reply)
    if (path && query) return readDatedTermsImpact(deps.prisma, actor, path.id, query.effectiveOn)
  }))
  const termParams = params.extend({ termId: z.string().uuid() })
  const termQuery = z.object({ effectiveOn: z.string().date().optional() }).strict()
  app.get(base + '/people/:id/terms/:termId/impact', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(termParams, request.params, reply)
    const { query: rawQuery } = readQueryAndEntity(request)
    const query = parse(termQuery, rawQuery, reply)
    if (path && query) return readTermImpact(deps.prisma, actor, path.id, path.termId, query.effectiveOn)
  }))
  app.get(base + '/periods/:id', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(params, request.params, reply)
    const { entityRef, query: rawQuery } = readQueryAndEntity(request)
    if (!path || !parse(empty, rawQuery, reply)) return
    try {
      return await payrollPeriod(
        deps.prisma,
        actor,
        path.id,
        deps.personDisplays,
        request.headers[PAYROLL_REPORTING_TIMEZONE_HEADER] === '1',
        entityRef ? { entityId: entityRef } : undefined,
      )
    } catch (error) { return entityNotFound(reply, error) }
  }))
  for (const download of [false, true]) {
    app.get(base + '/payslips/:id' + (download ? '/download' : ''), (request, reply) => run(request, reply, false, async actor => {
      const path = parse(params, request.params, reply)
      const { entityRef, query: rawQuery } = readQueryAndEntity(request)
      if (!path || !parse(empty, rawQuery, reply)) return
      try {
        const slip = await readPayslip(
          deps.prisma,
          actor,
          path.id,
          download,
          undefined,
          entityRef ? { entityId: entityRef } : undefined,
        )
        if (!download) return slip
        return reply.type('text/plain; charset=utf-8')
          .header('Content-Disposition', 'attachment; filename="' + payrollPayslipFileName(slip.view) + '"')
          .send(Buffer.from(readablePayslip(slip.view)))
      } catch (error) { return entityNotFound(reply, error) }
    }))
  }
}
