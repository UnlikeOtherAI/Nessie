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
import type { RouteDeps } from './types.js'

export function registerPayrollRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerPayrollCalculationRoutes(app, deps)
  registerPayrollImport(app, deps)
  registerPayrollTimeRoutes(app, deps)
  const run = createFinanceNativeRouteBoundary(deps)
  const base = '/api/v1/finance/payroll'
  const empty = z.object({}).strict(), params = z.object({ id: z.string().uuid() }).strict()
  for (const kind of ['periods', 'months'] as const) {
    app.get(base + '/' + kind + '/:id/working-papers', (request, reply) => run(request, reply, false, async (actor, protect) => {
      const schema = z.object({ id: kind === 'periods' ? z.string().uuid() : accountantMonth }).strict()
      const path = parse(schema, request.params, reply)
      if (!path || !parse(empty, request.query, reply)) return
      const selection = kind === 'periods' ? { runId: path.id } : { month: path.id }
      const requirements = [payrollRules.runView, payrollRules.runExport]
      return sendAccountantArchive(reply, request.signal, 'payroll-' + path.id + '.zip',
        work => protect(requirements, work), async add => {
          const papers = await stagePayrollPapers(deps.prisma, actor, selection,
            () => prepareEmployeeAccess(request, actor), add)
          return papers.recheck
        })
    }))
  }
  app.get(base + '/periods/:id/working-paper.csv', (request, reply) => run(request, reply, false, async (actor, protect) => {
    const path = parse(params, request.params, reply)
    if (!path || !parse(empty, request.query, reply)) return
    const papers = await protect([payrollRules.runView, payrollRules.runExport], () =>
      stagePayrollPapers(deps.prisma, actor, { runId: path.id }, () => prepareEmployeeAccess(request, actor)))
    await papers.recheck()
    return reply.type('text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="payroll-' + path.id + '.csv"').send(papers.csv!)
  }))
  app.get(base + '/setup', (request, reply) => run(request, reply, false, async actor => {
    if (parse(empty, request.query, reply)) return readPayrollSetup(deps.prisma, actor)
  }))
  app.post(base + '/setup', (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(PayrollSetupRequestSchema, request.body, reply)
    if (input) return savePayrollSetup(deps.prisma, actor, input.key, input.command)
  }))
  app.get(base + '/access', (request, reply) => run(request, reply, false, async actor => {
    if (parse(empty, request.query, reply)) return payrollAccess(deps.prisma, actor)
  }))
  app.get(base, (request, reply) => run(request, reply, false, async actor => {
    if (parse(empty, request.query, reply)) return payrollHome(deps.prisma, actor)
  }))
  app.post(base + '/commands', (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const body = parse(PayrollRequestSchema, request.body, reply)
    if (body) return savePayroll(deps.prisma, actor, body, deps.uoaAssuranceResolver)
  }))
  const dateQuery = z.object({ effectiveOn: z.string().date() }).strict()
  app.get(base + '/people/:id/terms/impact', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(params, request.params, reply)
    const query = parse(dateQuery, request.query, reply)
    if (path && query) return readDatedTermsImpact(deps.prisma, actor, path.id, query.effectiveOn)
  }))
  const termParams = params.extend({ termId: z.string().uuid() })
  const termQuery = z.object({ effectiveOn: z.string().date().optional() }).strict()
  app.get(base + '/people/:id/terms/:termId/impact', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(termParams, request.params, reply)
    const query = parse(termQuery, request.query, reply)
    if (path && query) return readTermImpact(deps.prisma, actor, path.id, path.termId, query.effectiveOn)
  }))
  app.get(base + '/periods/:id', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(params, request.params, reply)
    if (path && parse(empty, request.query, reply))
      return payrollPeriod(deps.prisma, actor, path.id, deps.personDisplays,
        request.headers[PAYROLL_REPORTING_TIMEZONE_HEADER] === '1')
  }))
  for (const download of [false, true]) {
    app.get(base + '/payslips/:id' + (download ? '/download' : ''), (request, reply) => run(request, reply, false, async actor => {
      const path = parse(params, request.params, reply)
      if (!path || !parse(empty, request.query, reply)) return
      const slip = await readPayslip(deps.prisma, actor, path.id, download)
      if (!download) return slip
      return reply.type('text/plain; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="' + payrollPayslipFileName(slip.view) + '"')
        .send(Buffer.from(readablePayslip(slip.view)))
    }))
  }
}
