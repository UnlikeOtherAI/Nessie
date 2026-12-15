import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PayrollCommand } from '@nessie/schemas/finance-payroll-records'
import { checkPolicyBatch } from '../policy.js'
import { FinanceNativeAccessError, type FinanceNativeRequirement } from '../finance-native-access.js'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'

const people = 'finance_payroll_people', run = 'finance_payroll_run'
export const payrollRules = {
  setupView: { resourceType: 'finance_payroll_setup', action: 'view' },
  setupAdmin: { resourceType: 'finance_payroll_setup', action: 'admin' },
  peopleView: { resourceType: people, action: 'view' }, peopleCreate: { resourceType: people, action: 'create' },
  peopleEdit: { resourceType: people, action: 'edit' }, runView: { resourceType: run, action: 'view' },
  runCreate: { resourceType: run, action: 'create' }, runEdit: { resourceType: run, action: 'edit' },
  runApprove: { resourceType: run, action: 'approve' }, runExport: { resourceType: run, action: 'export' },
} as const satisfies Record<string, FinanceNativeRequirement>
type Rule = keyof typeof payrollRules
export const commandRules = {
  employee: ['peopleView', 'peopleCreate'], member: ['peopleView', 'peopleEdit'], payslipName: ['peopleView', 'peopleEdit'], terms: ['peopleView', 'peopleEdit'],
  period: ['runView', 'runCreate'], entry: ['runView', 'runEdit', 'peopleView'],
  participation: ['runView', 'runEdit', 'peopleView'],
  prepareTermCorrection: ['peopleView', 'runView', 'runCreate'],
  approve: ['runView', 'runApprove'], finalize: ['runView', 'runEdit'], correct: ['runView', 'runCreate'],
  markPaid: ['runView', 'runEdit'], undoPayment: ['runView', 'runEdit'],
} as const satisfies Record<PayrollCommand['action'], readonly Rule[]>
export async function payrollPermissions(db: PrismaClient, source: AuthorizedActionContext) {
  if (source.actor.actorType !== 'user' || source.actionContext.agentCredentialId || source.actionContext.agentId ||
    source.actionContext.toolId)
    throw new FinanceNativeAccessError('person_required')
  const reject = (reason: string): never => { throw new FinanceNativeAccessError(reason === 'unavailable'
    ? 'authority_unavailable' : reason === 'not_found' ? 'scope_not_found' : 'authority_denied') }
  const actor = await requireFinanceHumanAccess(db, await prepareFinanceHumanAuthority(source, false, reject), reject)
  const rules = Object.keys(payrollRules) as Rule[]
  const decisions = await checkPolicyBatch(db, actor, rules.map(k => payrollRules[k]))
  return new Set(rules.filter((_, i) => decisions[i]?.allowed))
}
export const draftReader = (grants: Set<Rule>) => (['runEdit', 'runApprove', 'runCreate'] as const).find(k =>
  grants.has(k))

export const wasPreparedBy = async (tx: import('@prisma/client').Prisma.TransactionClient, bookId: string,
  periodId: string, actorId: string) =>
  !!await tx.payrollMutation.findFirst({ where: { bookId, actorId, OR: [
    { action: { in: ['period', 'correct', 'prepareTermCorrection'] }, resultId: periodId },
    { action: { in: ['entry', 'participation', 'roster_change', 'calculate', 'import', 'undoImport', 'time_prepare', 'time_day', 'time_rates', 'time_import', 'time_undoImport'] }, command: { path: ['periodId'], equals: periodId } },
  ] }, select: { key: true } })
