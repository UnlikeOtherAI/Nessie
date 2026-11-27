import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type PolicyAction, type PolicyResourceType } from '@nessie/schemas'
import type { PolicyRuleRow } from '@nessie/team-admin'
import { checkFinanceCashRecoveryPolicy, checkPolicyBatch, getEffectivePolicy } from '../src/services/policy.js'
import type { FinanceNativeRequirement } from '../src/services/finance-native-access.js'

const matrix = {
  finance_issuer: ['view', 'admin'], finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_credit: ['view', 'create'], finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'],
  finance_cash: ['view', 'create', 'edit', 'link', 'revoke'],
} as const
const resources = Object.keys(matrix) as Array<keyof typeof matrix>
const expected = resources.flatMap(resourceType =>
  matrix[resourceType].map(action => ({ resourceType, action }))) as FinanceNativeRequirement[]
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: 'human', roles: ['owner'] },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000001',
    teamId: '00000000-0000-4000-8000-000000000002', projectId: '00000000-0000-4000-8000-000000000011' },
  actionContext: { requestId: 'native-policy', channelId: '00000000-0000-4000-8000-000000000012', agentId: '00000000-0000-4000-8000-000000000013', toolId: '00000000-0000-4000-8000-000000000014' } })
type Row = PolicyRuleRow & { organizationId: string }
const row = (patch: Partial<Row> = {}): Row => ({ id: 'exact-grant', organizationId: actor.tenant.organizationId,
  resourceType: 'finance_invoice', action: 'create', scope: 'team', scopeId: actor.tenant.teamId!,
  effect: 'allow', priority: 100, conditions: null, actorType: 'user', actorId: actor.actor.actorId, ...patch })
const fixture = (rows: Row[] = []) => {
  const queries: Prisma.Sql[] = []
  const prisma = { $queryRaw: async (query: Prisma.Sql) => {
    queries.push(query)
    // Model every bound WHERE clause of loadRulesForChecks, including scope.
    assert.match(query.sql, /pr.organization_id = \?::uuid/)
    assert.match(query.sql, /pr.resource_type::text IN/)
    assert.match(query.sql, /pr.action::text IN/)
    assert.match(query.sql, /pr.scope_id IN/)
    const values = new Set(query.values)
    return rows.filter(r => values.has(r.organizationId) && values.has(r.resourceType)
      && values.has(r.action) && values.has(r.scopeId))
  } } as unknown as PrismaClient
  return { prisma, queries }
}
const nativeDecisions = async (prisma: PrismaClient, selected = actor) =>
  (await getEffectivePolicy(prisma, selected, resources)).decisions

test('effective discovery includes exactly the native pairs with no default grants or role bypass', async () => {
  const f = fixture()
  const all = await getEffectivePolicy(f.prisma, actor)
  assert.deepEqual(all.decisions.filter(d => resources.includes(d.resourceType as keyof typeof matrix))
    .map(({ resourceType, action }) => ({ resourceType, action })), expected)
  for (const role of ['owner', 'admin', 'member']) {
    const decisions = await nativeDecisions(f.prisma, { ...actor, actor: { ...actor.actor, roles: [role] } })
    assert.equal(decisions.length, 19)
    for (const d of decisions) assert.deepEqual(d.decision,
      { allowed: false, reasonCode: 'NO_MATCHING_ALLOW', policySource: 'none' })
  }
})

test('native discovery uses only explicit org/team/principal policy scopes and does not mutate the original', async () => {
  const f = fixture([row(), row({ scope: 'project', scopeId: '00000000-0000-4000-8000-000000000011', effect: 'deny' }),
    row({ scope: 'channel', scopeId: '00000000-0000-4000-8000-000000000012', effect: 'deny' }),
    row({ scope: 'agent', scopeId: '00000000-0000-4000-8000-000000000013', effect: 'deny' }),
    row({ scope: 'tool', scopeId: '00000000-0000-4000-8000-000000000014', effect: 'deny' }),
    row({ scopeId: 'sibling-team', effect: 'deny' }), row({ organizationId: 'foreign-org', effect: 'deny' })])
  const before = structuredClone(actor)
  const result = (await nativeDecisions(f.prisma)).find(d => d.resourceType === 'finance_invoice' && d.action === 'create')!
  assert.deepEqual(result.decision, { allowed: true, policyRuleId: 'exact-grant',
    policySource: 'team:' + actor.tenant.teamId + '/allow', reasonCode: 'ALLOWED' })
  assert.deepEqual(actor, before)
  for (const id of ['00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000014', 'sibling-team'])
    assert.ok(!f.queries[0]!.values.includes(id), id)
  const projectOnly = fixture([row({ scope: 'project', scopeId: '00000000-0000-4000-8000-000000000011' })])
  assert.equal((await nativeDecisions(projectOnly.prisma)).some(d => d.decision.allowed), false)
})

test('every native action is independent of view, drafts, books and other native resources', async () => {
  for (const requirement of expected.filter(r => r.action !== 'view')) {
    const f = fixture([row({ ...requirement }), row({ ...requirement, id: 'view-deny', action: 'view', effect: 'deny' }),
      row({ resourceType: 'finance_books', action: 'admin' }), row({ resourceType: 'finance_draft' })])
    const decisions = await nativeDecisions(f.prisma)
    assert.equal(decisions.filter(d => d.decision.allowed).length, 1)
    assert.equal(decisions.find(d => d.resourceType === requirement.resourceType && d.action === requirement.action)
      ?.decision.allowed, true)
  }
})

test('source discovery preserves canonical deny, approval-required and unmet-condition outcomes', async () => {
  for (const requirement of expected) {
    const conditional = fixture([row({ ...requirement, conditions: { requiresApproval: true,
      approvalActionType: 'fixture-only' } })])
    const result = await checkPolicyBatch(conditional.prisma, actor, [requirement])
    assert.deepEqual(result[0], { allowed: false, policyRuleId: 'exact-grant',
      policySource: 'team:' + actor.tenant.teamId + '/allow', reasonCode: 'APPROVAL_REQUIRED',
      requiresApproval: true, approvalActionType: 'fixture-only' })
    const denied = fixture([row({ ...requirement }), row({ ...requirement, id: 'org-deny', scope: 'organization',
      scopeId: actor.tenant.organizationId, effect: 'deny' })])
    assert.equal((await checkPolicyBatch(denied.prisma, actor, [requirement]))[0]?.reasonCode, 'EXPLICIT_DENY')
    const unmet = fixture([row({ ...requirement, conditions: { timeWindow: {
      startHour: 0, endHour: 0, daysOfWeek: [] } } })])
    assert.equal((await checkPolicyBatch(unmet.prisma, actor, [requirement]))[0]?.reasonCode, 'NO_MATCHING_ALLOW')
  }
})

test('missing team, invalid pairs and empty filters never produce a native allow or an empty SQL IN', async () => {
  const f = fixture([row({ scope: 'organization', scopeId: actor.tenant.organizationId })])
  const noTeam = { ...actor, tenant: { organizationId: actor.tenant.organizationId } }
  assert.ok((await nativeDecisions(f.prisma, noTeam)).every(d => d.decision.reasonCode === 'SCOPE_NOT_AVAILABLE'))
  assert.equal(f.queries.length, 0)
  assert.deepEqual(await getEffectivePolicy(f.prisma, actor, [], []), { decisions: [] })
  assert.deepEqual(await getEffectivePolicy(f.prisma, actor, resources, []), { decisions: [] })
  assert.deepEqual(await checkPolicyBatch(f.prisma, actor, []), [])
  const invalid: Array<{ resourceType: PolicyResourceType; action: PolicyAction }> = [
    { resourceType: 'finance_invoice', action: 'admin' }, { resourceType: 'finance_credit', action: 'assign' },
    { resourceType: 'finance_forecast', action: 'link' }, { resourceType: 'finance_issuer', action: 'create' },
    { resourceType: 'finance_settlement', action: 'edit' }]
  assert.ok((await checkPolicyBatch(f.prisma, actor, invalid)).every(d => !d.allowed))
  assert.equal(f.queries.length, 0)
  assert.deepEqual((await getEffectivePolicy(f.prisma, actor, resources, ['link'])).decisions
    .map(d => d.resourceType), ['finance_settlement', 'finance_cash'])
})

test('ordinary resource and existing draft/books discovery retain their previous scope and action set', async () => {
  const f = fixture([row({ resourceType: 'agent', scope: 'project', scopeId: '00000000-0000-4000-8000-000000000011' }),
    row({ resourceType: 'finance_draft', scope: 'project', scopeId: '00000000-0000-4000-8000-000000000011' }),
    row({ resourceType: 'finance_books', scope: 'project', scopeId: '00000000-0000-4000-8000-000000000011', action: 'admin' })])
  const result = (await getEffectivePolicy(f.prisma, actor, ['agent', 'finance_draft', 'finance_books'])).decisions
  assert.equal(result.length, 33)
  assert.equal(result.filter(d => d.decision.allowed).length, 3)
  assert.ok(f.queries[0]!.values.includes('00000000-0000-4000-8000-000000000011'))
})

test('cash operation recovery discovery and admission require an explicit selected-team rule', async () => {
  const resourceType = 'finance_cash_recovery'
  const allow = row({ resourceType, action: 'view' })
  const other = [row({ ...allow, scope: 'organization', scopeId: actor.tenant.organizationId }),
    row({ ...allow, scope: 'user', scopeId: actor.actor.actorId }), row({ ...allow, scopeId: 'sibling-team' })]
  for (const [rules, allowed] of [[other, false], [[...other, allow], true]] as const) {
    const { prisma } = fixture([...rules])
    const { decisions } = await getEffectivePolicy(prisma, actor, [resourceType])
    assert.deepEqual(decisions.map(decision => [decision.action, decision.decision.allowed]), [['view', allowed]])
    assert.equal((await checkFinanceCashRecoveryPolicy(prisma, actor)).allowed, allowed)
    assert.equal((await checkFinanceCashRecoveryPolicy(prisma, actor, 'edit')).allowed, false)
  }
})
