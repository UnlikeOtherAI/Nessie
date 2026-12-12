import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { RouteDeps } from '../src/routes/types.js'
import { registerFinanceTeamAccessRoutes } from '../src/routes/finance-team-access.js'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { payrollAccess } from '../src/services/finance-payroll/read.js'
import { payrollPermissions } from '../src/services/finance-payroll/access.js'
import { approvalLimits, payrollVisibilityLimit } from '../src/services/payroll-setup/approvals.js'
import { payrollRoles } from '../src/services/payroll-setup/roles.js'
import { payrollDelegation } from '../src/services/payroll-setup/role-grants.js'
import { requireFinanceHumanAccess } from '../src/services/finance-authority.js'
import { admitLocalFinanceHuman, createFinanceHumanAuthority } from './finance-authority.fixture.js'

test('payroll role changes isolate members, scope approvals and revoke only managed grants', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const organization = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: organization.id, name: 'Payroll access' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const sibling = await db.team.create({ data: { projectId: project.id } })
  const scope = { organizationId: organization.id, teamId: team.id }
  const person = async (teamId: string, superAdmin = false) => {
    const user = await db.user.create({ data: { superAdmin,
      organizationMembers: { create: { organizationId: organization.id, role: 'member' } },
      teamMembers: { create: { teamId, role: 'admin' } } } })
    return admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
      tenant: { ...scope, teamId }, actionContext: { requestId: randomUUID() } }))
  }
  const admin = await person(team.id, true), member = await person(team.id), outsider = await person(sibling.id)
  const app = Fastify()
  t.after(() => app.close())
  const session = { actor: admin }
  registerFinanceTeamAccessRoutes(app, { prisma: db, requireActorContext: () => session.actor,
    requireUserActor: () => true, parseHeaderValue: (value: string) => value, isJsonContentType: () => true,
    allowedCorsOrigins: new Set(['https://test.nessie.test']), config: { mode: 'local' } } as unknown as RouteDeps)
  const url = '/api/v1/finance/access/payroll'
  const put = (payload: Record<string, unknown>) => app.inject({ method: 'PUT', url, payload,
    headers: { origin: 'https://test.nessie.test' } })
  const userId = member.actor.actorId
  const book = await db.payrollBook.create({ data: scope })
  const employer = await db.payrollEmployer.create({ data: { bookId: book.id, country: 'GB' } })
  const department = await db.payrollDepartment.create({ data: { bookId: book.id, employerId: employer.id, name: 'Sales', costCode: 'S' } })
  const none = { roles: [], departmentIds: null }
  const limited = { roles: ['approver' as const], departmentIds: [department.id] }
  const change = { ...scope, userId, previous: none, assignment: limited }
  await assert.rejects(payrollRoles(db, member, change))
  await assert.rejects(payrollRoles(db, admin, { ...change, userId: outsider.actor.actorId }))
  await assert.rejects(payrollRoles(db, admin, { ...change,
    assignment: { ...limited, departmentIds: [randomUUID()] } }))
  assert.deepEqual([...(await payrollPermissions(db, admin))], [])
  const legacyRequest = await put({ ...change, previous: { role: null, departmentIds: null },
    assignment: { role: 'approver', departmentIds: [department.id] } })
  assert.equal(legacyRequest.statusCode, 200, legacyRequest.body)
  assert.deepEqual([...(await payrollPermissions(db, member))].sort(), ['runApprove', 'runView'])
  assert.deepEqual(await approvalLimits(db, scope, userId), [department.id])
  await assert.rejects(payrollRoles(db, admin, change))
  await createPolicyRule(db, { organizationId: organization.id, scope: 'team', scopeId: team.id,
    resourceType: 'finance_payroll_run', action: 'view', effect: 'allow', createdBy: admin.actor.actorId,
    bindings: [{ actorType: 'user', actorId: userId }] })
  await payrollRoles(db, admin, { ...change, previous: limited, assignment: none })
  assert.deepEqual([...(await payrollPermissions(db, member))], ['runView'])
  assert.deepEqual(await approvalLimits(db, scope, userId), [])
  // Reconstitute an assignment written by the single-role release. Its rule IDs stay intact when setup is added.
  const legacyIds = []
  for (const action of ['view', 'approve'] as const) {
    const rule = await createPolicyRule(db, { organizationId: organization.id, scope: 'team', scopeId: team.id,
      resourceType: 'finance_payroll_run', action, effect: 'allow', createdBy: admin.actor.actorId,
      bindings: [{ actorType: 'user', actorId: userId }] }, ['payroll-role', team.id, userId, 'finance_payroll_run', action].join(':'))
    legacyIds.push(rule.id)
  }
  await db.payrollApproverLimit.update({ where: { bookId_actorId: { bookId: book.id, actorId: userId } },
    data: { departmentIds: [department.id] } })
  const delegate = await person(team.id)
  const lower = { ...change, previous: limited, assignment: { ...limited, roles: ['approver', 'setup'] as ('approver' | 'setup')[] } }
  const give = (action: 'bind' | 'view' | 'admin', effect: 'allow' | 'deny' = 'allow') => createPolicyRule(db, {
    organizationId: organization.id, scope: 'team', scopeId: team.id, resourceType: 'finance_payroll_setup',
    action, effect, createdBy: admin.actor.actorId, bindings: [{ actorType: 'user', actorId: delegate.actor.actorId }],
  })
  await give('view')
  await give('admin')
  await assert.rejects(payrollRoles(db, delegate, lower))
  await give('bind')
  session.actor = delegate
  const response = await put(lower)
  assert.equal(response.statusCode, 200, response.body)
  const loaded = await app.inject(url)
  assert.equal(loaded.statusCode, 200, loaded.body)
  assert.deepEqual(loaded.json().data.available, ['setup'])
  assert.deepEqual(loaded.json().data.members.find((m: { userId: string }) => m.userId === userId).assignment,
    lower.assignment)
  assert.equal(await db.policyRule.count({ where: { id: { in: legacyIds } } }), 2)
  assert.deepEqual(await approvalLimits(db, scope, userId), [department.id])
  await assert.rejects(payrollRoles(db, delegate, { ...change, userId: delegate.actor.actorId }))
  await assert.rejects(payrollRoles(db, delegate, { ...change, previous: lower.assignment, assignment: none }))
  const manager = { roles: ['manager', 'approver', 'setup'] as ('manager' | 'approver' | 'setup')[], departmentIds: [department.id] }
  await payrollRoles(db, admin, { ...change, previous: lower.assignment, assignment: manager })
  assert.equal(await payrollVisibilityLimit(db, scope, userId), null)
  assert.deepEqual(await approvalLimits(db, scope, userId), [department.id])
  const accountant = { roles: ['accountant' as const, 'approver' as const], departmentIds: [department.id] }
  await payrollRoles(db, admin, { ...change, previous: manager, assignment: accountant })
  await createPolicyRule(db, { organizationId: organization.id, scope: 'team', scopeId: team.id,
    resourceType: 'finance_payroll_people', action: 'create', effect: 'allow', createdBy: admin.actor.actorId,
    bindings: [{ actorType: 'user', actorId: userId }] })
  const reader = await payrollAccess(db, member)
  assert.equal(reader.peopleVisible, true)
  assert.deepEqual(reader.allowedCommands, ['approve'])
  await give('bind', 'deny')
  await assert.rejects(payrollRoles(db, delegate))
  await db.user.update({ where: { id: admin.actor.actorId }, data: { superAdmin: false } })
  await assert.rejects(payrollRoles(db, admin, change))
})

test('payroll delegation requires the active UOA selected-team administrator, independent of organisation ownership', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  const unique = randomUUID()
  const org = await db.organization.create({ data: { externalOrgId: 'org-' + unique } })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Bound payroll access' } })
  const externalTeamId = 'team-' + unique
  const team = await db.team.create({ data: { projectId: project.id,
    externalOrgId: org.externalOrgId, externalTeamId } })
  const user = await db.user.create({ data: { uoaSub: 'payroll-' + unique } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorId: user.id, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: unique,
      uoaIdentity: { subject: user.uoaSub, organizationId: org.externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 } } })
  const human = await createFinanceHumanAuthority(db, source, [externalTeamId])
  t.after(async () => { await human.close(); await db.$disconnect() })
  for (const action of ['view', 'bind', 'admin'] as const) await createPolicyRule(db, {
    organizationId: org.id, scope: 'team', scopeId: team.id, resourceType: 'finance_payroll_setup',
    action, effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }],
  })
  const roles = async () => {
    const actor = await requireFinanceHumanAccess(db, await human.admit(), reason => { throw new Error(reason) })
    return payrollDelegation(db, actor)
  }
  human.state.role = 'owner'
  assert.deepEqual(await roles(), [])
  human.state.teamRoles[externalTeamId] = 'admin'
  assert.deepEqual(await roles(), ['setup'])
  human.state.teamRoles[externalTeamId] = 'member'
  assert.deepEqual(await roles(), [])
  assert.equal(await db.teamMember.count({ where: { teamId: team.id, userId: user.id } }), 0)
})
