import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  PayrollTimeQuery,
  PayrollTimeRequest,
  OwnPayrollTimeCommand,
} from '@nessie/schemas/finance-payroll-time'
import { payrollPermissions, payrollRules } from '../services/finance-payroll/access.js'
import { prepareFinanceNativeAccess } from '../services/finance-native-access.js'
import { readTime } from '../services/payroll-time/read.js'
import { writeTime } from '../services/payroll-time/write.js'
import {
  createFinanceNativeRouteBoundary,
  parseFinanceNativeTransport as parse,
} from './finance-native-boundary.js'
import { employeeBoundary } from './finance-employee.js'
import type { RouteDeps } from './types.js'

export function registerPayrollTimeRoutes(app: FastifyInstance, deps: RouteDeps) {
  const staff = createFinanceNativeRouteBoundary(deps),
    own = employeeBoundary(deps)
  const me = '/api/v1/finance/me/time',
    path = '/api/v1/finance/payroll/time',
    empty = z.object({}).strict()
  const managers = [
    payrollRules.peopleView,
    payrollRules.runView,
    payrollRules.peopleEdit,
    payrollRules.runEdit,
  ]
  app.get(path, (req, res) =>
    staff(req, res, false, async (actor, protect) => {
      const query = parse(PayrollTimeQuery, req.query, res)
      if (!query) return
      const grants = await payrollPermissions(deps.prisma, actor)
      const manager = grants.has('peopleEdit') && grants.has('runEdit')
      const rules = manager
        ? managers
        : grants.has('runApprove') ? [payrollRules.runView, payrollRules.runApprove]
        : [payrollRules.peopleView, payrollRules.runView, payrollRules.runExport]
      const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
      return protect(rules, () => readTime(deps.prisma, { scope, manager, actorId: actor.actor.actorId }, query))
    }),
  )
  app.post(path, (req, res) =>
    staff(req, res, true, async (actor, protect) => {
      const input = parse(PayrollTimeRequest, req.body, res)
      if (!input || !parse(empty, req.query, res)) return
      const admissions = await Promise.all(
        managers.map((rule) => prepareFinanceNativeAccess(deps.prisma, actor, rule)),
      )
      const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
      return protect(managers, () =>
        writeTime(
          deps.prisma,
          {
            scope,
            actorId: actor.actor.actorId,
            manager: true,
            check: async (tx) => {
              for (const admission of admissions) {
                await admission.lockForCommit(tx)
                await admission.consume(tx)
              }
            },
          },
          input.key,
          input.command,
        ),
      )
    }),
  )
  app.get(me, (req, res) =>
    own(req, res, async (access) => {
      const query = parse(PayrollTimeQuery.omit({ department: true }), req.query, res)
      if (query)
        return readTime(
          deps.prisma,
          { scope: access.scope, manager: false, actorId: access.actor.actor.actorId, subject: access.uoaSubject },
          query,
        )
    }),
  )
  app.post(me, (req, res) =>
    own(req, res, async (access) => {
      const input = parse(PayrollTimeRequest.extend({ command: OwnPayrollTimeCommand }), req.body, res)
      if (input && parse(empty, req.query, res))
        return writeTime(
          deps.prisma,
          {
            scope: access.scope,
            manager: false,
            subject: access.uoaSubject,
            actorId: access.actor.actor.actorId,
            check: (tx) => access.check(tx),
          },
          input.key,
          input.command,
        )
    }),
  )
}
