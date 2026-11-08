import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type PolicyAction } from '@nessie/schemas'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { getEffectivePolicy } from '../src/services/policy.js'
import type { FinanceNativeRequirement } from '../src/services/finance-native-access.js'

const dbAvailable = Boolean(process.env.DATABASE_URL
  && new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'))
const dbTest = dbAvailable ? test : test.skip
const matrix = {
  finance_issuer: ['view', 'admin'], finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_credit: ['view', 'create'], finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'],
} as const
const resources = Object.keys(matrix) as Array<keyof typeof matrix>
const requirements = resources.flatMap(resourceType =>
  matrix[resourceType].map(action => ({ resourceType, action }))) as FinanceNativeRequirement[]
const fixture = async () => {
  assert.ok(dbAvailable, 'Use an exclusive migrated clients_finance database')
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const user = await prisma.user.create({ data: { uoaSub: 'native-policy-' + suffix } })
  const org = await prisma.organization.create({ data: { externalOrgId: 'native-policy-' + suffix } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Policy discovery' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: 'native-policy-' + suffix } })
  // This fixture exercises policy metadata, not live membership or native access admission.
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id, projectId: project.id },
    actionContext: { requestId: suffix } })
  const grant = (requirement: FinanceNativeRequirement, options: {
    scope?: 'team' | 'organization' | 'project'; scopeId?: string; effect?: 'allow' | 'deny';
    conditions?: Record<string, unknown>; role?: string;
  } = {}) => createPolicyRule(prisma, { organizationId: org.id, ...requirement,
    scope: options.scope ?? 'team', scopeId: options.scopeId ?? team.id,
    effect: options.effect ?? 'allow', conditions: options.conditions, createdBy: user.id,
    bindings: [{ actorType: options.role ? 'role' : 'user', actorId: options.role ?? user.id }],
  })
  const discover = async (actions?: PolicyAction[]) =>
    (await getEffectivePolicy(prisma, actor, resources, actions)).decisions
  const close = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
  return { prisma, actor, user, org, project, team, grant, discover, close }
}

dbTest('native SQL discovery exposes only supported pairs and exact source rules; create does not need view/books', async t => {
  const f = await fixture(); t.after(f.close)
  let decisions = await f.discover()
  assert.deepEqual(decisions.map(({ resourceType, action }) => ({ resourceType, action })), requirements)
  assert.ok(decisions.every(d => !d.decision.allowed))
  for (const requirement of requirements.filter(r => r.action !== 'view')) {
    const rule = await f.grant(requirement)
    decisions = await f.discover()
    const entry = decisions.find(d => d.resourceType === requirement.resourceType && d.action === requirement.action)!
    assert.deepEqual(entry.decision, { allowed: true, reasonCode: 'ALLOWED', policyRuleId: rule.id,
      policySource: 'team:' + f.team.id + '/allow' })
    assert.ok(decisions.filter(d => d.action === 'view').every(d => !d.decision.allowed))
  }
  assert.equal(await f.prisma.policyRule.count({ where: { organizationId: f.org.id,
    resourceType: { in: ['finance_books', 'finance_draft'] } } }), 0)
})

dbTest('native SQL discovery excludes ambient project, sibling team and foreign organization rules', async t => {
  const f = await fixture(); t.after(f.close)
  const requirement = { resourceType: 'finance_invoice', action: 'create' } as const
  await f.grant(requirement, { scope: 'project', scopeId: f.project.id })
  await f.grant(requirement, { scopeId: randomUUID() })
  assert.ok((await f.discover()).every(d => !d.decision.allowed))
  const rule = await f.grant(requirement)
  const foreign = await f.prisma.organization.create({ data: { externalOrgId: 'foreign-policy-' + randomUUID() } })
  try {
    await createPolicyRule(f.prisma, { organizationId: foreign.id, ...requirement,
      scope: 'team', scopeId: f.team.id, effect: 'deny', createdBy: f.user.id,
      bindings: [{ actorType: 'user', actorId: f.user.id }] })
    const result = (await f.discover(['create'])).find(d => d.resourceType === 'finance_invoice')!
    assert.equal(result.decision.policyRuleId, rule.id)
    const changedProject = { ...f.actor, tenant: { ...f.actor.tenant, projectId: randomUUID() } }
    assert.deepEqual(await getEffectivePolicy(f.prisma, changedProject, resources),
      await getEffectivePolicy(f.prisma, f.actor, resources))
    const sibling = { ...f.actor, tenant: { ...f.actor.tenant, teamId: randomUUID() } }
    assert.ok((await getEffectivePolicy(f.prisma, sibling, resources)).decisions.every(d => !d.decision.allowed))
  } finally { await f.prisma.organization.delete({ where: { id: foreign.id } }) }
})

dbTest('native SQL discovery retains approval_required, deny and owner/admin management equality without a bypass', async t => {
  const f = await fixture(); t.after(f.close)
  const requirement = { resourceType: 'finance_settlement', action: 'link' } as const
  const rule = await f.grant(requirement, { role: 'owner', conditions: { requiresApproval: true } })
  for (const role of ['owner', 'admin']) {
    const actor = { ...f.actor, actor: { ...f.actor.actor, roles: [role] } }
    const entry = (await getEffectivePolicy(f.prisma, actor, ['finance_settlement'], ['link'])).decisions[0]!
    assert.equal(entry.decision.reasonCode, 'APPROVAL_REQUIRED')
    assert.equal(entry.decision.policyRuleId, rule.id)
    assert.equal(entry.decision.requiresApproval, true)
  }
  await f.prisma.policyRule.update({ where: { id: rule.id }, data: { conditions: {
    timeWindow: { startHour: 0, endHour: 0, daysOfWeek: [] } } } })
  assert.equal((await f.discover(['link']))[0]?.decision.reasonCode, 'NO_MATCHING_ALLOW')
  await f.prisma.policyRule.update({ where: { id: rule.id }, data: { conditions: {} } })
  await f.grant(requirement, { scope: 'organization', scopeId: f.org.id, effect: 'deny' })
  assert.equal((await f.discover(['link']))[0]?.decision.reasonCode, 'EXPLICIT_DENY')
})
