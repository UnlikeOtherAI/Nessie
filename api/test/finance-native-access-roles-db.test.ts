import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { financeTeamAccess } from '../src/services/finance-team-access.js'
import { prepareFinanceNativeAccess } from '../src/services/finance-native-access.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

test('selected-team cash roles require explicit delegation and preserve independently authored rules', {
  skip: !process.env.DATABASE_URL || !new URL(process.env.DATABASE_URL).pathname.includes('clients_finance'),
}, async t => {
  const db = new PrismaClient()
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Team accounts' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const other = await db.team.create({ data: { projectId: project.id } })
  const makePerson = async (teamId: string, role: 'admin' | 'member') => {
    const user = await db.user.create({ data: { organizationMembers: { create: { organizationId: org.id, role: 'member' } },
      teamMembers: { create: { teamId, role } } } })
    return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: org.id, teamId }, actionContext: { requestId: 'finance-role-test' } }))
  }
  const manager = await makePerson(team.id, 'admin')
  const recipient = await makePerson(team.id, 'member')
  const sibling = await makePerson(other.id, 'member')
  t.after(async () => {
    await db.organization.delete({ where: { id: org.id } })
    await db.user.deleteMany({ where: { id: { in: [manager, recipient, sibling].map(p => p.actor.actorId) } } })
    await db.$disconnect()
  })
  const change = { teamId: team.id, userId: recipient.actor.actorId, previous: null, role: 'reader' } as const
  const grant = (action: 'view' | 'bind' | 'edit' | 'link' | 'create', userId: string,
    effect: 'allow' | 'deny' = 'allow', scopeId = team.id) => createPolicyRule(db, {
    organizationId: org.id, resourceType: 'finance_cash', action, scope: 'team', scopeId, effect,
    createdBy: manager.actor.actorId, bindings: [{ actorType: 'user', actorId: userId }],
  })
  const read = () => prepareFinanceNativeAccess(db, recipient, { resourceType: 'finance_cash', action: 'view' })
  await grant('view', manager.actor.actorId)
  await grant('bind', manager.actor.actorId, 'allow', other.id)
  assert.deepEqual((await financeTeamAccess(db, manager)).members, [])
  await assert.rejects(financeTeamAccess(db, manager, change), { reason: 'policy_denied' })
  await grant('bind', '*')
  assert.deepEqual((await financeTeamAccess(db, manager)).roles, [])
  await grant('bind', manager.actor.actorId)
  assert.deepEqual((await financeTeamAccess(db, manager)).roles, ['reader'])
  await assert.rejects(financeTeamAccess(db, manager, { ...change, role: 'bookkeeper' }), { reason: 'policy_denied' })
  await assert.rejects(financeTeamAccess(db, manager, { ...change, userId: sibling.actor.actorId }), { reason: 'policy_denied' })
  await assert.rejects(financeTeamAccess(db, manager, { ...change, userId: manager.actor.actorId }), { reason: 'policy_denied' })
  await financeTeamAccess(db, manager, change)
  await read()
  await assert.rejects(financeTeamAccess(db, manager, { ...change, teamId: other.id }), { reason: 'policy_denied' })
  await assert.rejects(financeTeamAccess(db, manager, { ...change, role: null }), { reason: 'policy_denied' })
  await assert.rejects(prepareFinanceNativeAccess(db, recipient, { resourceType: 'finance_cash', action: 'edit' }),
    { reason: 'policy_denied' })
  for (const action of ['create', 'edit', 'link'] as const) await grant(action, manager.actor.actorId)
  await financeTeamAccess(db, manager, { ...change, previous: 'reader', role: 'bookkeeper' })
  await prepareFinanceNativeAccess(db, recipient, { resourceType: 'finance_cash', action: 'edit' })
  await grant('bind', recipient.actor.actorId)
  assert.deepEqual((await financeTeamAccess(db, recipient)).members, [])
  const deny = await grant('view', recipient.actor.actorId, 'deny')
  await assert.rejects(read(), { reason: 'policy_denied' })
  const independent = await grant('edit', recipient.actor.actorId)
  await financeTeamAccess(db, manager, { ...change, previous: 'bookkeeper', role: null })
  assert.equal(await db.policyRule.count({ where: { id: { in: [deny.id, independent.id] } } }), 2)
  await db.policyRule.delete({ where: { id: deny.id } })
  await assert.rejects(read(), { reason: 'policy_denied' })
  await db.organizationMember.updateMany({ where: { userId: recipient.actor.actorId, organizationId: org.id },
    data: { deactivatedAt: new Date() } })
  assert.deepEqual((await financeTeamAccess(db, manager)).members, [])
  await assert.rejects(financeTeamAccess(db, manager, change), { reason: 'policy_denied' })
  await db.teamMember.deleteMany({ where: { userId: manager.actor.actorId, teamId: team.id } })
  await assert.rejects(financeTeamAccess(db, manager, change))
})
