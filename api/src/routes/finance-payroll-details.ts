import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  OwnPayrollDetailsSchema, PayrollDetailDecisionSchema, PayrollDetailInboxSchema, PayrollDetailRequestSchema,
} from '@nessie/schemas/finance-payroll-records'
import {
  decidePayrollDetails, payrollDetailInbox, readOwnPayrollDetails, requestPayrollDetails, withdrawPayrollDetails,
} from '../services/finance-payroll/own-details.js'
import { interactivePresence } from '../services/secret-reveal-verification.js'
import { employeeBoundary, noFields } from './finance-employee.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const ownUrl = '/api/v1/finance/me/details'
const inboxUrl = '/api/v1/finance/payroll/detail-requests'
const uuid = z.string().uuid()
const list = z.object({
  employeeId: uuid.optional(), page: z.coerce.number().int().min(1).max(1000000).default(1),
}).strict()
const item = z.object({ employeeId: uuid, id: uuid }).strict()

export function registerPayrollDetailsRoutes(app: FastifyInstance, deps: RouteDeps) {
  const own = employeeBoundary(deps)
  const withdrawal = employeeBoundary(deps, { emptyBody: true })
  const staff = createFinanceNativeRouteBoundary(deps)
  app.get(ownUrl, (req, res) => own(req, res, async access => {
    if (!parse(noFields, req.query, res)) return
    return OwnPayrollDetailsSchema.parse(await readOwnPayrollDetails(deps.prisma, access))
  }))
  app.post(ownUrl + '/requests', (req, res) => own(req, res, async access => {
    if (!parse(noFields, req.query, res)) return
    const input = parse(PayrollDetailRequestSchema, req.body, res)
    if (input) return requestPayrollDetails(deps.prisma, access, input)
  }))
  app.post(ownUrl + '/requests/:employeeId/:id/withdraw', (req, res) => withdrawal(req, res, async access => {
    const path = parse(item, req.params, res)
    if (path && parse(noFields, req.query, res) && parse(noFields, req.body, res))
      return withdrawPayrollDetails(deps.prisma, access, path.employeeId, path.id)
  }))
  app.get(inboxUrl, (req, res) => staff(req, res, false, async actor => {
    interactivePresence(req, actor)
    const query = parse(list, req.query, res)
    if (!query) return
    const result = await payrollDetailInbox(deps.prisma, actor, query.employeeId, query.page)
    return PayrollDetailInboxSchema.parse(result)
  }))
  app.post(inboxUrl + '/:employeeId/:id', (req, res) => staff(req, res, true, async actor => {
    interactivePresence(req, actor)
    if (!parse(noFields, req.query, res)) return
    const path = parse(item, req.params, res)
    const input = path && parse(PayrollDetailDecisionSchema, req.body, res)
    if (path && input) return decidePayrollDetails(deps.prisma, actor, path.employeeId, path.id, input)
  }))
}
