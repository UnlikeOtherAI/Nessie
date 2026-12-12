import { Prisma, type PrismaClient } from '@prisma/client'
import { parsePayrollApproverLimits, writeAuditEntryInTransaction } from '@nessie/db'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import type { PayrollRoleChangeSchema } from '@nessie/schemas/finance-payroll-setup'
import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot } from '@nessie/team-admin'
import type { z } from 'zod'
import { prepareFinanceHumanAuthority, requireFinanceHumanAccess } from '../finance-authority.js'
import { FinanceNativeAccessError } from '../finance-native-access.js'
import { lockPayrollBook } from '../finance-payroll/command.js'
import { assignedRoles, grants, lockPayrollGrantChanges, payrollDelegation, payrollSelfAssignable,
  payrollTeamAdmin, rolePrefix } from './role-grants.js'
import { createPolicyRule, deletePolicyRule } from '../policy-rules.js'

const denied = (): never => { throw new FinanceNativeAccessError('policy_denied') }
type Change = z.infer<typeof PayrollRoleChangeSchema>
const sameDepartments = (a: string[] | null, b: string[] | null) =>
  a === null || b === null ? a === b : a.length === b.length && a.every(id => b.includes(id))

/** Finance Access writes ordinary payroll policies and records the role change in the same transaction. */
export async function payrollRoles(db: PrismaClient, actor: AuthorizedActionContext, change?: Change,
  roster?: Parameters<typeof prepareTeamMembershipSnapshot>[3], includeSelf = false) {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId! }
  const author = actor.actor.actorId
  if (!scope.teamId || actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId ||
    actor.actionContext.agentId || actor.actionContext.toolId ||
    change && (change.organizationId !== scope.organizationId || change.teamId !== scope.teamId)) return denied()
  actor = await prepareFinanceHumanAuthority(actor, true, denied)
  const current = await requireFinanceHumanAccess(db, actor, denied)
  const editingSelf = change?.userId === author
  const teamAdmin = (includeSelf || editingSelf) && await payrollTeamAdmin(db, current)
  if (!teamAdmin && !(await payrollDelegation(db, current)).length) return denied()
  const snapshot = current.actionContext.uoaTeamRoles
    ? await prepareTeamMembershipSnapshot(db, actor, undefined, roster, teamAdmin) : null
  const prefix = 'payroll-role:' + scope.teamId + ':'
  return db.$transaction(async tx => {
    if (change) {
      await lockPayrollBook(tx, scope)
      await lockPayrollGrantChanges(tx, scope.organizationId)
      if (!snapshot) {
        if (editingSelf) {
          // Block new memberships and role changes while establishing the sole local administrator.
          await tx.$queryRaw`SELECT id FROM teams WHERE id = ${scope.teamId}::uuid FOR UPDATE`
          await tx.$queryRaw`SELECT tm.id FROM team_members tm JOIN organization_members om ON om.user_id = tm.user_id
            AND om.organization_id = ${scope.organizationId}::uuid WHERE tm.team_id = ${scope.teamId}::uuid
            ORDER BY tm.user_id FOR SHARE OF tm, om`
        }
        const ids = [author, change.userId].sort()
        await tx.$queryRaw(Prisma.sql`SELECT id FROM organization_members WHERE organization_id = ${scope.organizationId}::uuid
          AND user_id::text IN (${Prisma.join(ids)}) ORDER BY user_id FOR SHARE`)
        await tx.$queryRaw(Prisma.sql`SELECT id FROM team_members WHERE team_id = ${scope.teamId}::uuid
          AND user_id::text IN (${Prisma.join(ids)}) ORDER BY user_id FOR SHARE`)
      }
    }
    const admitted = await requireFinanceHumanAccess(tx, actor, denied)
    const available = await payrollDelegation(tx, admitted)
    const mayCheckSelf = teamAdmin && await payrollTeamAdmin(tx, admitted)
    if (!available.length && (!mayCheckSelf || change && !editingSelf)) return denied()
    const members = snapshot ? await consumeTeamMembershipSnapshot(tx, snapshot, scope)
      : (await tx.teamMember.findMany({ where: { teamId: scope.teamId, user: { organizationMembers: {
        some: { organizationId: scope.organizationId, deactivatedAt: null } } } },
      select: { userId: true, role: true, user: { select: { displayName: true } } } }))
        .map(m => ({ userId: m.userId, teamRole: m.role, displayName: m.user.displayName }))
    const soleAdmin = mayCheckSelf && members.some(m => m.userId === author && isAdminRole(m.teamRole))
      && members.every(m => m.userId === author || m.teamRole === 'member' || m.teamRole === 'viewer')
    if ((!available.length || editingSelf) && !soleAdmin) return denied()
    const rules = await tx.policyRule.findMany({ where: { organizationId: scope.organizationId, scope: 'team',
      scopeId: scope.teamId, seedKey: { startsWith: prefix } }, include: { bindings: true } })
    const book = await tx.payrollBook.findUnique({ where: { organizationId_teamId: scope }, select: { id: true, approverLimits: true } })
    const departments = book && available.length ? await tx.payrollDepartment.findMany({
      where: { bookId: book.id, archived: false }, select: { id: true, name: true }, orderBy: { name: 'asc' },
    }) : []
    const limitsMap = book ? parsePayrollApproverLimits(book.approverLimits) : {}
    const eligible = members.filter(m => m.userId === author ? soleAdmin : available.length > 0)
    const assignments = eligible.flatMap(m => {
      const owned = rules.filter(r => r.seedKey?.startsWith(prefix + m.userId + ':'))
      const roles = assignedRoles(owned, rolePrefix(scope.teamId, m.userId), m.userId)
      const departmentIds = Object.hasOwn(limitsMap, m.userId) ? limitsMap[m.userId]! : null
      if (!roles) return []
      return [{ userId: m.userId, displayName: m.displayName ?? null, assignment: { roles, departmentIds: roles.includes('approver') ? departmentIds : null } }]
    })
    const own = assignments.find(m => m.userId === author)
    const selfAssignable = own ? await payrollSelfAssignable(tx, admitted, own.assignment.roles,
      Object.hasOwn(limitsMap, author)) : []
    if (!change) return { ...scope, available, departments, members: assignments.map(m =>
      m.userId === author ? { ...m, selfAssignable } : m) }
    const member = assignments.find(m => m.userId === change.userId)
    const desired = change.assignment
    const permitted = editingSelf ? selfAssignable : available
    if (!member || !permitted.length || !sameDepartments(member.assignment.roles, change.previous.roles) ||
      editingSelf && desired.roles.includes('approver') &&
        !sameDepartments(desired.departmentIds, member.assignment.departmentIds) ||
      !sameDepartments(member.assignment.departmentIds, change.previous.departmentIds) ||
      [...new Set([...desired.roles, ...member.assignment.roles])].some(role =>
        (desired.roles.includes(role) !== member.assignment.roles.includes(role) || role === 'approver' &&
          !sameDepartments(desired.departmentIds, member.assignment.departmentIds)) && !permitted.includes(role)) ||
      !editingSelf && desired.departmentIds?.some(id => !departments.some(d => d.id === id))) return denied()
    const memberPrefix = rolePrefix(scope.teamId, member.userId)
    const existing = rules.filter(r => r.seedKey?.startsWith(memberPrefix))
    const legacy = existing.filter(r => r.seedKey?.startsWith(memberPrefix + 'finance_payroll_'))
    const oldRole = assignedRoles(legacy, memberPrefix, member.userId)?.[0]
    const keep = new Set<string>()
    for (const role of desired.roles) {
      for (const [resourceType, action] of grants[role]) {
        const key = memberPrefix + (role === oldRole ? '' : role + ':') + resourceType + ':' + action
        keep.add(key)
        if (!existing.some(r => r.seedKey === key)) await createPolicyRule(tx, { organizationId: scope.organizationId,
          scope: 'team', scopeId: scope.teamId, resourceType, action, effect: 'allow', createdBy: author,
          bindings: [{ actorType: 'user', actorId: member.userId }] }, key)
      }
    }
    for (const rule of existing) if (!keep.has(rule.seedKey!)) await deletePolicyRule(tx, rule.id, scope.organizationId)
    // Removing a scoped assignment must never expand an independently authored view or approval grant.
    if (!editingSelf) {
      const retainedLimit = !desired.roles.includes('approver') && Object.hasOwn(limitsMap, member.userId) ? [] : desired.departmentIds
      if (retainedLimit !== null) {
        const record = book ?? await tx.payrollBook.create({ data: scope })
        const nextLimits = { ...limitsMap, [member.userId]: retainedLimit }
        await tx.payrollBook.update({
          where: { id: record.id },
          data: { approverLimits: nextLimits as unknown as Prisma.InputJsonValue },
        })
      } else if (book && Object.hasOwn(limitsMap, member.userId)) {
        const nextLimits = { ...limitsMap }
        delete nextLimits[member.userId]
        await tx.payrollBook.update({
          where: { id: book.id },
          data: { approverLimits: nextLimits as unknown as Prisma.InputJsonValue },
        })
      }
    }
    await writeAuditEntryInTransaction(tx, { ...scope, actorId: author, actorType: 'user', resourceType: 'policy',
      resourceId: member.userId, requestId: actor.actionContext.requestId, action: 'policy.updated', outcome: 'success',
      metadata: { operation: editingSelf ? 'payroll.role.self' : 'payroll.role', previous: change.previous, assignment: desired } })
    await requireFinanceHumanAccess(tx, actor, denied)
    return { ...scope, available, departments: [], members: [] }
  }, { isolationLevel: 'ReadCommitted', timeout: 15000 })
}
