import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas'
import { financeCashRoleActions, type FinanceCashRole, type FinanceRoleChangeSchema } from '@nessie/schemas/finance-cash'
import { buildScopeChain, loadRulesForChecks, resolveDecision, prepareTeamMembershipSnapshot,
  consumeTeamMembershipSnapshot } from '@nessie/team-admin'
import type { z } from 'zod'
import { financePolicyActor, prepareFinanceHumanAuthority, requireFinanceHumanAccess,
  type FinanceAuthorityReject } from './finance-authority.js'
import { FinanceNativeAccessError } from './finance-native-access.js'
import { createPolicyRule, deletePolicyRule } from './policy-rules.js'

type Db = Prisma.TransactionClient
const operations = financeCashRoleActions.bookkeeper
const roles = ['reader', 'bookkeeper'] as const
const deny = (): never => { throw new FinanceNativeAccessError('policy_denied') }
const reject: FinanceAuthorityReject = failure => {
  throw new FinanceNativeAccessError(failure === 'unavailable' ? 'authority_unavailable' : 'authority_denied')
}

/** Delegating requires a current team administrator and an explicit, unconditional team Bind.
 * Each operation also needs its own unconditional allow. Current denies and approvals take precedence.
 */
async function delegatableRoles(db: Db, source: AuthorizedActionContext) {
  const actor = await requireFinanceHumanAccess(db, source, reject)
  const { organizationId, teamId } = actor.tenant
  const team = await db.team.findFirst({ where: { id: teamId!, project: { organizationId } },
    select: { externalTeamId: true } })
  if (!team) return []
  const role = team.externalTeamId ? actor.actionContext.uoaTeamRoles?.[team.externalTeamId]
    : (await db.teamMember.findUnique({ where: { teamId_userId: { teamId: teamId!, userId: actor.actor.actorId } },
      select: { role: true } }))?.role
  if (!isAdminRole(role)) return []
  const chain = buildScopeChain(financePolicyActor(actor))
  const grants = await loadRulesForChecks(db, organizationId, chain.scopeIds, ['finance_cash'], ['bind', ...operations])
  const allowed = (action: string) => {
    const rows = grants.get('finance_cash|' + action) ?? []
    return resolveDecision(rows, chain).allowed && resolveDecision(rows.filter(row => !row.conditions
      && (action !== 'bind' || (row.scope === 'team' && row.scopeId === teamId && row.actorId !== '*'
        && (row.actorType === 'user' || row.actorType === 'role')))), chain).allowed
  }
  return allowed('bind') ? roles.filter(name => financeCashRoleActions[name].every(allowed)) : []
}

const ruleKey = (team: string, user: string, action: string) => ['finance-role', team, user, action].join(':')
const managedRules = async (db: Db, organizationId: string, teamId: string) => {
  const rows = await db.policyRule.findMany({ where: { organizationId, scope: 'team', scopeId: teamId,
    resourceType: 'finance_cash', seedKey: { startsWith: 'finance-role:' + teamId + ':' } },
    include: { bindings: true } })
  const members = new Map<string, Map<string, string>>()
  for (const row of rows) {
    const binding = row.bindings[0]
    // An operator may edit a rule separately. Never adopt an altered rule or delete another binding.
    if (row.effect !== 'allow' || row.conditions || row.bindings.length !== 1 || binding?.actorType !== 'user'
      || row.seedKey !== ruleKey(teamId, binding.actorId, row.action)) continue
    const rules = members.get(binding.actorId) ?? new Map<string, string>()
    rules.set(row.action, row.id)
    members.set(binding.actorId, rules)
  }
  return members
}

const roleOf = (rules?: Map<string, string>): FinanceCashRole | null =>
  operations.every(action => rules?.has(action)) ? 'bookkeeper' : rules?.has('view') ? 'reader' : null

export async function financeTeamAccess(db: PrismaClient, source: AuthorizedActionContext,
  change?: z.infer<typeof FinanceRoleChangeSchema>,
  roster?: Parameters<typeof prepareTeamMembershipSnapshot>[3]) {
  if (source.actionContext.agentCredentialId || source.actionContext.agentId || source.actionContext.toolId) deny()
  const actor = await prepareFinanceHumanAuthority(source, true, reject)
  const { organizationId } = actor.tenant
  const teamId = actor.tenant.teamId!
  const userId = actor.actor.actorId
  if (change && (change.teamId !== teamId || change.userId === userId)) deny()
  const available = await delegatableRoles(db, actor)
  if (!available.length) {
    if (change) deny()
    return { teamId, roles: [], members: [] }
  }
  const currentActor = await requireFinanceHumanAccess(db, actor, reject)
  const snapshot = currentActor.actionContext.uoaTeamRoles
    ? await prepareTeamMembershipSnapshot(db, actor, undefined, roster) : null
  return db.$transaction(async tx => {
    if (change) {
      // Use the policy writer's own exclusive keys in stable order, including insertion of a new deny.
      for (const action of ['bind', ...operations].sort()) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(finance_native_policy_lock_key(
          ${organizationId}::uuid, 'finance_cash', ${action}::text))`
      }
      if (!snapshot) {
        const ids = [userId, change.userId].sort()
        await tx.$queryRaw(Prisma.sql`SELECT id FROM organization_members WHERE organization_id = ${organizationId}::uuid
          AND user_id::text IN (${Prisma.join(ids)}) ORDER BY user_id FOR SHARE`)
        await tx.$queryRaw(Prisma.sql`SELECT id FROM team_members WHERE team_id = ${teamId}::uuid
          AND user_id::text IN (${Prisma.join(ids)}) ORDER BY user_id FOR SHARE`)
      }
    }
    const permitted = await delegatableRoles(tx, actor)
    if (!permitted.length) {
      if (change) deny()
      return { teamId, roles: [], members: [] }
    }
    const people = snapshot
      ? (await consumeTeamMembershipSnapshot(tx, snapshot, { organizationId, teamId })).filter(member => !member.guest)
      : (await tx.teamMember.findMany({ where: { teamId, user: { organizationMembers: {
        some: { organizationId, deactivatedAt: null } } } }, select: { userId: true,
          user: { select: { displayName: true } } } }))
        .map(row => ({ userId: row.userId, displayName: row.user.displayName }))
    const assignments = await managedRules(tx, organizationId, teamId)
    if (change) {
      if (!people.some(person => person.userId === change.userId)) deny()
      const existing = assignments.get(change.userId) ?? new Map<string, string>()
      const previous = roleOf(existing)
      if (existing.size !== (previous ? financeCashRoleActions[previous].length : 0)
        || previous !== change.previous || (previous && !permitted.includes(previous))
        || (change.role && !permitted.includes(change.role))) deny()
      const desired: readonly string[] = change.role ? financeCashRoleActions[change.role] : []
      for (const action of operations) {
        const id = existing.get(action)
        if (id && !desired.includes(action)) await deletePolicyRule(tx, id, organizationId)
        if (!id && desired.includes(action)) await createPolicyRule(tx, { organizationId, scope: 'team', scopeId: teamId,
          resourceType: 'finance_cash', action, effect: 'allow', createdBy: userId,
          bindings: [{ actorType: 'user', actorId: change.userId }] }, ruleKey(teamId, change.userId, action))
      }
      await writeAuditEntryInTransaction(tx, { organizationId, teamId, actorId: userId, actorType: 'user',
        resourceType: 'policy', resourceId: change.userId, action: 'policy.updated', outcome: 'success',
        requestId: actor.actionContext.requestId, metadata: { previous, role: change.role, operation: 'finance.role' } })
      const current = await delegatableRoles(tx, actor)
      if (!current.length || (previous && !current.includes(previous)) ||
        (change.role && !current.includes(change.role))) deny()
      return { teamId, roles: current, members: [] }
    }
    const current = await delegatableRoles(tx, actor)
    if (!current.length) return { teamId, roles: [], members: [] }
    return { teamId, roles: current, members: people.filter(person => person.userId !== userId)
      .map(person => ({ userId: person.userId, displayName: person.displayName ?? null,
        role: roleOf(assignments.get(person.userId)) })) }
  }, { timeout: 15000 })
}
