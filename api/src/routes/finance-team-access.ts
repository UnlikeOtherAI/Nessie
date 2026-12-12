import type { UoaRosterDeps } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceRoleChangeSchema, FinanceTeamAccessSchema } from '@nessie/schemas/finance-cash'
import { payrollSelfAssignmentHeader, PayrollRoleChangeSchema, PayrollRolesWorkspaceSchema } from '@nessie/schemas/finance-payroll-setup'
import { payrollRoles } from '../services/payroll-setup/roles.js'
import { financeTeamAccess } from '../services/finance-team-access.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

export function registerFinanceTeamAccessRoutes(app: FastifyInstance, deps: RouteDeps,
  roster?: Pick<UoaRosterDeps, 'fetchImpl' | 'resolveHost'>) {
  const run = createFinanceNativeRouteBoundary(deps)
  const path = '/api/v1/finance/access'
  const empty = z.object({}).strict()
  app.get(path + '/payroll', (request, reply) => run(request, reply, false, async actor => {
    if (!parse(empty, request.query, reply)) return reply
    const includeSelf = request.headers[payrollSelfAssignmentHeader] === '1'
    return PayrollRolesWorkspaceSchema.parse(await payrollRoles(deps.prisma, actor, undefined, roster, includeSelf))
  }))
  app.put(path + '/payroll', (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return reply
    const change = parse(PayrollRoleChangeSchema, request.body, reply)
    if (change) return PayrollRolesWorkspaceSchema.parse(await payrollRoles(deps.prisma, actor, change, roster))
  }))
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    if (parse(empty, request.query, reply)) return FinanceTeamAccessSchema.parse(
      await financeTeamAccess(deps.prisma, actor, undefined, roster))
  }))
  app.put(path, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceRoleChangeSchema, request.body, reply)
    if (input) return FinanceTeamAccessSchema.parse(await financeTeamAccess(deps.prisma, actor, input, roster))
  }))
}
