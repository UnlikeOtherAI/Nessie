import type { Prisma } from '@prisma/client'
import { parsePayrollApproverLimits } from '@nessie/db'
import type { AuthorizedActionContext, PolicyAction } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas'
import { PayrollRoleSchema, type PayrollRole } from '@nessie/schemas/finance-payroll-setup'
import { buildScopeChain, loadRulesForChecks, resolveDecision } from '@nessie/team-admin'
import { financePolicyActor } from '../finance-authority.js'
import { supportedPayrollConditions } from '../finance-payroll/policy.js'

const people = 'finance_payroll_people', run = 'finance_payroll_run', setup = 'finance_payroll_setup'
type Resource = typeof people | typeof run | typeof setup
type Grant = readonly [Resource, PolicyAction]
export const grants: Record<PayrollRole, readonly Grant[]> = {
  manager: [[people, 'view'], [people, 'create'], [people, 'edit'], [run, 'view'], [run, 'create'], [run, 'edit'],
    [run, 'export'], [setup, 'view']],
  approver: [[run, 'view'], [run, 'approve']], setup: [[setup, 'view'], [setup, 'admin']],
  accountant: [[people, 'view'], [run, 'view'], [run, 'export']],
}
type ManagedRule = Prisma.PolicyRuleGetPayload<{ include: { bindings: true } }>
export const rolePrefix = (teamId: string, userId: string) => ['payroll-role', teamId, userId, ''].join(':')
export function assignedRoles(owned: ManagedRule[], prefix: string, userId: string) {
  const matched = new Set<string>()
  const legacy = owned.filter(r => r.seedKey?.startsWith(prefix + 'finance_payroll_'))
  const roles = PayrollRoleSchema.options.filter(role => {
    for (const segment of [role + ':', '']) {
      const found = grants[role].map(([resource, action]) => owned.find(r =>
        r.resourceType === resource && r.action === (action === 'export' ? 'export_action' : action)
        && r.seedKey === prefix + segment + resource + ':' + action && r.effect === 'allow' && !r.conditions
        && !r.priority && r.bindings.length === 1 && r.bindings[0]?.actorType === 'user' && r.bindings[0].actorId === userId))
      // Old keys encoded exactly one whole role. Overlapping subsets do not imply an additional role.
      if ((!segment && found.length !== legacy.length) || found.some(r => !r)) continue
      for (const r of found) if (r) matched.add(r.id)
      return true
    }
    return false
  })
  return matched.size === owned.length ? roles : null
}

export async function lockPayrollGrantChanges(tx: Prisma.TransactionClient, organizationId: string) {
  const verbs = new Set([setup + ':bind', ...Object.values(grants).flatMap(rules => rules.map(g => g.join(':')))])
  for (const verb of [...verbs].sort()) {
    const [resource, action] = verb.split(':')
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(finance_native_policy_lock_key(
      ${organizationId}::uuid, ${resource}::text, ${action}::text))`
  }
}

export async function payrollTeamAdmin(tx: Prisma.TransactionClient, actor: AuthorizedActionContext) {
  const { organizationId, teamId } = actor.tenant, userId = actor.actor.actorId
  const team = await tx.team.findFirst({ where: { id: teamId!, project: { organizationId } },
    select: { externalTeamId: true } })
  if (!team) return false
  const role = team.externalTeamId ? actor.actionContext.uoaTeamRoles?.[team.externalTeamId]
    : (await tx.teamMember.findUnique({ where: { teamId_userId: { teamId: teamId!, userId } },
      select: { role: true } }))?.role
  return isAdminRole(role)
}

// Bootstrap missing allows only. An unconditional self-grant would outlive a time window or
// bypass an approval condition, so preserve every applicable restriction, even outside its window.
export async function payrollSelfAssignable(tx: Prisma.TransactionClient, actor: AuthorizedActionContext,
  existing: PayrollRole[], departmentLimited: boolean) {
  const { organizationId, teamId } = actor.tenant
  const roles: PayrollRole[] = ['manager', 'approver', 'setup']
  const actions = [...new Set<PolicyAction>(['bind', ...roles.flatMap(role => grants[role].map(([, action]) => action))])]
  const rows = await loadRulesForChecks(tx, organizationId, [teamId!], [setup, people, run], actions)
  const chain = buildScopeChain(financePolicyActor(actor))
  function unrestricted(resource: Resource, action: PolicyAction) {
    const restrictions = (rows.get(resource + '|' + action) ?? []).filter(r =>
      r.scope === 'team' && r.scopeId === teamId && (r.effect === 'deny' || r.conditions))
      .map(r => ({ ...r, effect: 'deny', conditions: null }))
    return resolveDecision(restrictions, chain).reasonCode === 'NO_MATCHING_ALLOW'
  }
  return roles.filter(role => existing.includes(role) || (unrestricted(setup, 'bind')
    && (!departmentLimited || role === 'setup') && grants[role].every(([r, a]) => unrestricted(r, a))))
}

export async function payrollDelegation(tx: Prisma.TransactionClient, actor: AuthorizedActionContext) {
  const { organizationId, teamId } = actor.tenant, userId = actor.actor.actorId
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM users WHERE id = ${userId}::uuid AND super_admin FOR SHARE`
  if (admins.length) return [...PayrollRoleSchema.options]
  if (!await payrollTeamAdmin(tx, actor)) return []
  const chain = buildScopeChain(financePolicyActor(actor))
  const rows = await loadRulesForChecks(tx, organizationId, [teamId!], [setup, people, run],
    ['bind', 'view', 'create', 'edit', 'approve', 'export', 'admin'])
  // A role the administrator gave themselves supplies payroll access only. Even an existing
  // Bind cannot use those new rules as the basis for delegating to another person.
  const selfGranted = new Set((await tx.policyRule.findMany({ where: { organizationId, scope: 'team',
    scopeId: teamId!, createdBy: userId, seedKey: { startsWith: rolePrefix(teamId!, userId) } },
    select: { id: true } })).map(rule => rule.id))
  function allowed(resource: Resource, action: PolicyAction) {
    const rules = (rows.get(resource + '|' + action) ?? []).filter(r => r.scope === 'team' && r.scopeId === teamId
      && !(r.effect === 'allow' && selfGranted.has(r.id)))
      .flatMap(r => supportedPayrollConditions(r.conditions) ? [r] : r.effect === 'deny' ? [{ ...r, conditions: null }] : [])
    return resolveDecision(rules, chain).allowed && resolveDecision(rules.filter(r => !r.conditions &&
      (action !== 'bind' || r.actorId !== '*' && ['user', 'role'].includes(r.actorType))), chain).allowed
  }
  if (!allowed(setup, 'bind')) return []
  const book = await tx.payrollBook.findUnique({
    where: { organizationId_teamId: { organizationId, teamId: teamId! } },
    select: { approverLimits: true },
  })
  const limit = Object.hasOwn(parsePayrollApproverLimits(book?.approverLimits), userId)
  // A department-scoped delegator cannot extend their visibility by granting a wider role to someone else.
  return PayrollRoleSchema.options.filter(name => (!limit || name === 'setup') && grants[name].every(([r, a]) => allowed(r, a)))
}
