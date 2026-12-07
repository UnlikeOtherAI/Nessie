import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { AuthorizedActionContext, PolicyAction } from '@nessie/schemas'
import { PayrollRoleSchema, type PayrollRole, type PayrollRoleChangeSchema } from '@nessie/schemas/finance-payroll-setup'
import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot } from '@nessie/team-admin'
import type { z } from 'zod'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { lockPayrollBook } from '../finance-payroll/command.js'
import { createPolicyRule, deletePolicyRule } from '../policy-rules.js'

const people = 'finance_payroll_people', run = 'finance_payroll_run', setup = 'finance_payroll_setup'
type Grant = readonly [typeof people | typeof run | typeof setup, PolicyAction]
const grants: Record<PayrollRole, readonly Grant[]> = {
  manager: [[people, 'view'], [people, 'create'], [people, 'edit'], [run, 'view'], [run, 'create'], [run, 'edit'],
    [run, 'export'], [setup, 'view']],
  approver: [[run, 'view'], [run, 'approve']], setup: [[setup, 'view'], [setup, 'admin']],
  accountant: [[people, 'view'], [run, 'view'], [run, 'export']],
}
const denied = (): never => { throw new FinanceNativeAccessError('policy_denied') }
type Change = z.infer<typeof PayrollRoleChangeSchema>
const sameDepartments = (a: string[] | null, b: string[] | null) =>
  a === null || b === null ? a === b : a.length === b.length && a.every(id => b.includes(id))

/** Called by the same human policy administrator gate as the individual payroll rule writer. */
export async function payrollRoles(db: PrismaClient, actor: AuthorizedActionContext, change?: Change) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const author = actor.actor.actorId
  if (!scope.teamId || actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId ||
    actor.actionContext.agentId || actor.actionContext.toolId || change && (change.userId === author ||
      change.organizationId !== scope.organizationId || change.teamId !== scope.teamId)) return denied()
  actor = await prepareFinanceHumanAuthority(actor, true, denied)
  const current = await requireFinanceHumanAccess(db, actor, denied)
  const snapshot = current.actionContext.uoaTeamRoles ? await prepareTeamMembershipSnapshot(db, actor) : null
  const prefix = 'payroll-role:' + scope.teamId + ':'
  return db.$transaction(async tx => {
    if (change) {
      await lockPayrollBook(tx, scope)
      if (!snapshot) {
        const ids = [author, change.userId].sort()
        await tx.$queryRaw(Prisma.sql`SELECT id FROM organization_members WHERE organization_id = ${scope.organizationId}::uuid
          AND user_id::text IN (${Prisma.join(ids)}) ORDER BY user_id FOR SHARE`)
        await tx.$queryRaw(Prisma.sql`SELECT id FROM team_members WHERE team_id = ${scope.teamId}::uuid
          AND user_id::text IN (${Prisma.join(ids)}) ORDER BY user_id FOR SHARE`)
      }
    }
    const admins = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${author}::uuid AND super_admin FOR SHARE`
    if (!admins.length) return denied()
    await requireFinanceHumanAccess(tx, actor, denied)
    const members = snapshot ? await consumeTeamMembershipSnapshot(tx, snapshot, scope)
      : (await tx.teamMember.findMany({ where: { teamId: scope.teamId, user: { organizationMembers: {
        some: { organizationId: scope.organizationId, deactivatedAt: null } } } },
      select: { userId: true, user: { select: { displayName: true } } } }))
        .map(m => ({ userId: m.userId, displayName: m.user.displayName }))
    const rules = await tx.policyRule.findMany({ where: { organizationId: scope.organizationId, scope: 'team',
      scopeId: scope.teamId, seedKey: { startsWith: prefix } }, include: { bindings: true } })
    const book = await tx.payrollBook.findUnique({ where: { organizationId_teamId: scope }, select: { id: true } })
    const departments = book ? await tx.payrollDepartment.findMany({ where: { bookId: book.id, archived: false },
      select: { id: true, name: true }, orderBy: { name: 'asc' } }) : []
    const limits = book ? await tx.payrollApproverLimit.findMany({ where: { bookId: book.id } }) : []
    const assignments = members.filter(m => m.userId !== author).flatMap(m => {
      const owned = rules.filter(r => r.seedKey?.startsWith(prefix + m.userId + ':'))
      const role = PayrollRoleSchema.options.find(name => grants[name].length === owned.length && grants[name].every(
        ([resource, action]) => owned.some(r => r.resourceType === resource && r.action === (action === 'export' ? 'export_action' : action)
          && r.seedKey === [prefix + m.userId, resource, action].join(':') && r.effect === 'allow' && !r.conditions
          && r.priority === 0 && r.bindings.length === 1 && r.bindings[0]?.actorType === 'user' && r.bindings[0].actorId === m.userId))) ?? null
      const departmentIds = limits.find(l => l.actorId === m.userId)?.departmentIds ?? null
      if (owned.length && (!role || departmentIds !== null && role !== 'approver')) return []
      return [{ userId: m.userId, displayName: m.displayName ?? null, assignment: { role, departmentIds: role === 'approver' ? departmentIds : null } }]
    })
    if (!change) return { ...scope, departments, members: assignments }
    const member = assignments.find(m => m.userId === change.userId)
    const desired = change.assignment
    if (!member || member.assignment.role !== change.previous.role ||
      !sameDepartments(member.assignment.departmentIds, change.previous.departmentIds) ||
      desired.departmentIds?.some(id => !departments.some(d => d.id === id))) return denied()
    for (const rule of rules.filter(r => r.seedKey?.startsWith(prefix + member.userId + ':')))
      await deletePolicyRule(tx, rule.id, scope.organizationId)
    if (desired.role) for (const [resourceType, action] of grants[desired.role])
      await createPolicyRule(tx, { organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId,
        resourceType, action, effect: 'allow', createdBy: author, bindings: [{ actorType: 'user', actorId: member.userId }] },
      [prefix + member.userId, resourceType, action].join(':'))
    // Removing a scoped assignment must never expand an independently authored view or approval grant.
    const retainedLimit = !desired.role && limits.some(l => l.actorId === member.userId) ? [] : desired.departmentIds
    if (retainedLimit !== null) {
      const record = book ?? await tx.payrollBook.create({ data: scope })
      const where = { bookId: record.id, actorId: member.userId }
      await tx.payrollApproverLimit.upsert({ where: { bookId_actorId: where },
        create: { ...where, departmentIds: retainedLimit },
        update: { departmentIds: retainedLimit } })
    } else if (book) await tx.payrollApproverLimit.deleteMany({ where: { bookId: book.id, actorId: member.userId } })
    await writeAuditEntryInTransaction(tx, { ...scope, actorId: author, actorType: 'user', resourceType: 'policy',
      resourceId: member.userId, requestId: actor.actionContext.requestId, action: 'policy.updated', outcome: 'success',
      metadata: { operation: 'payroll.role', previous: change.previous, assignment: desired } })
    return { ...scope, departments: [], members: [] }
  }, { isolationLevel: 'Serializable', timeout: 15000 })
}
