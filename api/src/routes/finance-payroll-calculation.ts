import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { PayrollApplyRequestSchema, PayrollCountryFactsWriteSchema, PayrollPreviewRequestSchema } from '@nessie/schemas/finance-payroll-live'
import { appendPayrollFacts, readPayrollFacts } from '../services/finance-payroll/country-facts.js'
import { applyPayrollPreview, previewPayroll } from '../services/finance-payroll/run-calculation.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const person = z.object({ workerId:z.string().uuid().toLowerCase() }).strict()
const runPerson = person.extend({ runId:z.string().uuid().toLowerCase() })
const dated = z.object({ asOf:z.string().date() }).strict(), empty = z.object({}).strict()

export function registerPayrollCalculationRoutes(app:FastifyInstance,deps:RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const facts = '/api/v1/finance/payroll/people/:workerId/country-facts'
  const calculation = '/api/v1/finance/payroll/runs/:runId/people/:workerId/calculation/'
  app.get(facts,(req,reply) => run(req,reply,false,async actor => {
    const path = parse(person,req.params,reply)
    if (!path) return
    const query = parse(dated,req.query,reply)
    if (query) return readPayrollFacts(deps.prisma,actor,path.workerId,query.asOf)
  }))
  app.post(facts,(req,reply) => run(req,reply,true,async actor => {
    const path = parse(person,req.params,reply)
    if (!path || !parse(empty,req.query,reply)) return
    const body = parse(PayrollCountryFactsWriteSchema,req.body,reply)
    if (body) return appendPayrollFacts(deps.prisma,actor,path.workerId,body)
  }))
  app.post(calculation + 'preview',(req,reply) => run(req,reply,true,async actor => {
    const path = parse(runPerson,req.params,reply)
    if (!path || !parse(empty,req.query,reply)) return
    const body = parse(PayrollPreviewRequestSchema,req.body,reply)
    if (body) return previewPayroll(deps.prisma,actor,path.runId,path.workerId,body.expectedVersion)
  }))
  app.post(calculation + 'apply',(req,reply) => run(req,reply,true,async actor => {
    const path = parse(runPerson,req.params,reply)
    if (!path || !parse(empty,req.query,reply)) return
    const body = parse(PayrollApplyRequestSchema,req.body,reply)
    if (body) return applyPayrollPreview(deps.prisma,actor,path.runId,path.workerId,body)
  }))
}
