import type { PayrollPeriod, Prisma } from '@prisma/client'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { assignedRoles, rolePrefix } from './role-grants.js'
import { departmentPeriods } from '../finance-payroll/participation-scope.js'
import { conflict, missing, PayrollError } from '../finance-payroll/records.js'

type Tx = Prisma.TransactionClient
type Team = { organizationId: string; teamId: string }
export async function approvalLimits(tx: Tx, team: Team, actorId: string) {
  const limit = await tx.payrollApproverLimit.findFirst({ where: { actorId,
    book: { organizationId: team.organizationId, teamId: team.teamId } }, select: { departmentIds: true } })
  return limit?.departmentIds ?? null
}
/** Only explicit, intact role bundles can broaden a scoped approver's other payroll duties.
 * Legacy or independently authored grants keep the existing department boundary. */
export async function payrollVisibilityLimit(tx: Tx, team: Team, actorId: string, allowAccountant = false) {
  const limit = await approvalLimits(tx, team, actorId)
  if (limit === null) return null
  const prefix = rolePrefix(team.teamId, actorId)
  const owned = await tx.policyRule.findMany({ where: { organizationId: team.organizationId, scope: 'team',
    scopeId: team.teamId, seedKey: { startsWith: prefix } }, include: { bindings: true } })
  const roles = assignedRoles(owned, prefix, actorId)
  return roles?.includes('manager') || allowAccountant && roles?.includes('accountant') ? null : limit
}
export async function requireUnrestrictedPayroll(tx: Tx, team: Team, actorId: string) {
  if (await payrollVisibilityLimit(tx, team, actorId) !== null) throw new FinanceNativeAccessError('policy_denied')
}
export async function requireApprovalVisibility(tx: Tx, team: Team, actorId: string, periodId: string) {
  const limit = await approvalLimits(tx, team, actorId)
  if (limit !== null && !(await departmentPeriods(tx, team, limit, periodId)).length) return missing()
}
// An unassigned person needs an unrestricted approver. An empty limit sees and approves nothing.
export function approvalCoverage(departments: (string | null)[], allowed: string[] | null, signed: string[]) {
  const required = [...new Set(departments.map(id => id ?? 'unassigned'))]
  const pending = required.filter(id => !signed.includes(id))
  const eligible = pending.filter(id => allowed === null || allowed.includes(id))
  return { eligible, complete: required.length > 0 && pending.length === eligible.length }
}
export async function approveDepartments(tx: Tx, period: PayrollPeriod,
  actorId: string, departments: (string | null)[], completeRoster: boolean) {
  const where = { periodId: period.id, version: period.version }
  const signed = await tx.payrollDepartmentApproval.findMany({ where, select: { groupKey: true } })
  const limit = await tx.payrollApproverLimit.findUnique({ where: {
    bookId_actorId: { bookId: period.bookId, actorId } } })
  const { eligible, complete } = approvalCoverage(departments,
    limit?.departmentIds ?? null, signed.map(row => row.groupKey))
  if (!eligible.length) {
    if (signed.length) return conflict()
    throw new FinanceNativeAccessError('policy_denied')
  }
  if (complete && !completeRoster) throw new PayrollError('incomplete')
  await tx.payrollDepartmentApproval.createMany({ data: eligible.map(groupKey => ({ ...where, actorId, groupKey })) })
  return complete
}
