import { registerPayrollTimeRoutes } from './finance-payroll-time.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { payrollPayslipFileName, PayrollRequestSchema } from '@nessie/schemas/finance-payroll-records'
import { PayrollSetupRequestSchema } from '@nessie/schemas/finance-payroll-setup'
import { readPayrollSetup, savePayrollSetup } from '../services/payroll-setup/settings.js'
import { savePayroll } from '../services/finance-payroll/command.js'
import { payrollAccess, payrollHome, payrollPeriod, readPayslip } from '../services/finance-payroll/read.js'
import { readablePayslip } from '../services/finance-payroll/payslip-view.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { registerPayrollCalculationRoutes } from './finance-payroll-calculation.js'
import { registerPayrollImport } from './payroll-import.js'
import type { RouteDeps } from './types.js'

export function registerPayrollRoutes(app: FastifyInstance, deps: RouteDeps) {
  registerPayrollCalculationRoutes(app, deps)
  registerPayrollImport(app, deps)
  registerPayrollTimeRoutes(app, deps)
  const run = createFinanceNativeRouteBoundary(deps)
  const base = '/api/finance/payroll'
  const empty = z.object({}).strict(), params = z.object({ id: z.string().uuid() }).strict()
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
  app.get(base + '/periods/:id', (request, reply) => run(request, reply, false, async actor => {
    const path = parse(params, request.params, reply)
    if (path && parse(empty, request.query, reply)) return payrollPeriod(deps.prisma, actor, path.id)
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
