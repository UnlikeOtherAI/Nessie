import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { defaultPayrollSettings, type PayrollRole } from '@nessie/schemas/finance-payroll-setup'
import { registerFinanceTeamAccessRoutes } from '../src/routes/finance-team-access.js'
import { registerPayrollRoutes } from '../src/routes/finance-payroll.js'
import type { RouteDeps } from '../src/routes/types.js'
import { payrollRoles } from '../src/services/payroll-setup/roles.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman, createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { openJourneyRoster } from './fixtures/finance-journey-roster.js'
import { base, dates, requireDb } from './finance-payroll.fixture.js'

const url = '/api/finance/access/payroll'
const headers = { origin: 'https://test.nessie.test' }
const assignment = (...roles: PayrollRole[]) => ({ roles, departmentIds: null as string[] | null })
const none = assignment(), setup = assignment('setup'), duties = assignment('manager', 'approver', 'setup')

type RosterPage = { data: { teamRole: string }[]; total: number; meta: { hasMore: boolean } }
async function fixture(t: TestContext, page?: (response: RosterPage, cursor: string | null) => unknown) {
  const db = new PrismaClient()
  const externalTeamId = randomUUID(), externalOrgId = randomUUID()
  const org = await db.organization.create({ data: { externalOrgId } })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Role assignment' } })
  const team = await db.team.create({ data: { projectId: project.id, externalOrgId, externalTeamId } })
  const scope = { organizationId: org.id, teamId: team.id }
  async function person() {
    const user = await db.user.create({ data: { uoaSub: randomUUID() } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: user.id, actorType: 'user' }, tenant: scope,
      actionContext: { requestId: randomUUID(), uoaIdentity: { subject: user.uoaSub, organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 } } })
    return { userId: user.id, human: await createFinanceHumanAuthority(db, actor, [externalTeamId]) }
  }
  const me = await person(), other = await person()
  me.human.state.teamRoles[externalTeamId] = 'admin'
  const actor = await me.human.admit(), roster = openJourneyRoster(me.human, other.human)
  const app = Fastify()
  t.after(async () => {
    await app.close()
    roster.close()
    try { await Promise.all([me.human.close(), other.human.close()]) } finally { await db.$disconnect() }
  })
  const deps = { prisma: db, requireActorContext: () => actor, requireUserActor: () => true,
    parseHeaderValue: (value: string) => value, isJsonContentType: () => true,
    allowedCorsOrigins: new Set([headers.origin]), config: { mode: 'local' } } as unknown as RouteDeps
  registerFinanceTeamAccessRoutes(app, deps, { ...roster.transport, fetchImpl: async (url, init) => {
    const response = await roster.transport.fetchImpl(url, init)
    return response.ok && page ? Response.json(page(await response.json() as RosterPage, url.searchParams.get('cursor')))
      : response
  } })
  registerPayrollRoutes(app, deps)
  const body = (previous: ReturnType<typeof assignment>, next: ReturnType<typeof assignment>) =>
    ({ ...scope, userId: me.userId, previous, assignment: next })
  const put = (payload: Record<string, unknown>) => app.inject({ method: 'PUT', url, headers, payload })
  const read = async () => {
    const result = await app.inject({ url, headers: { 'x-nessie-payroll-self-assignment': '1' } })
    assert.equal(result.statusCode, 200, result.body)
    return result.json().data
  }
  const write = async (path: string, command: Record<string, unknown>) => {
    const result = await app.inject({ method: 'POST', url: base + path, headers, payload: { key: randomUUID(), command } })
    assert.equal(result.statusCode, 200, result.body)
    return result.json().data.id as string
  }
  return { db, scope, me, other, externalTeamId, app, read, write, body, put }
}

requireDb('a sole UOA team admin with another member explicitly grants and revokes only their own payroll duties', async t => {
  const { db, scope, me, other, app, read, body, put } = await fixture(t)
  const access = await read()
  assert.deepEqual(access.available, [])
  assert.deepEqual(access.departments, [])
  assert.deepEqual(access.members.map((m: { userId: string }) => m.userId), [me.userId])
  assert.deepEqual(access.members[0].selfAssignable, ['manager', 'approver', 'setup'])
  assert.equal((await app.inject(base)).statusCode, 403)
  for (const forbidden of [{ userId: other.userId }, { teamId: randomUUID() }, { organizationId: randomUUID() },
    { assignment: assignment('accountant') }]) {
    assert.equal((await put({ ...body(none, duties), ...forbidden })).statusCode, 403)
  }
  // An independent Bind may delegate only independently held payroll permissions.
  await createPolicyRule(db, { organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId,
    resourceType: 'finance_payroll_setup', action: 'bind', effect: 'allow', createdBy: other.userId,
    bindings: [{ actorType: 'user', actorId: me.userId }] })
  assert.equal((await put(body(none, duties))).statusCode, 200)
  assert.deepEqual((await read()).available, [])
  assert.equal((await put({ ...body(none, setup), userId: other.userId })).statusCode, 403)
  assert.equal((await app.inject(base)).statusCode, 200)
  assert.equal((await put(body(none, setup))).statusCode, 403)
  assert.equal((await put(body(duties, none))).statusCode, 200)
  assert.equal((await app.inject(base)).statusCode, 403)
  assert.equal((await app.inject(base + '/setup')).statusCode, 403)
  const audit = await db.auditLog.findMany({ where: { ...scope, actorId: me.userId, resourceId: me.userId,
    action: 'policy.updated' }, orderBy: { createdAt: 'asc' }, select: { metadata: true } })
  assert.deepEqual(audit.map(a => a.metadata), [
    { operation: 'payroll.role.self', previous: none, assignment: duties },
    { operation: 'payroll.role.self', previous: duties, assignment: none }])
  assert.equal(await db.teamMember.count({ where: { teamId: scope.teamId } }), 0)
})

requireDb('self-assignment requires one verified team admin at save, independent of organisation roles', async t => {
  const { me, other, externalTeamId, read, body, put } = await fixture(t)
  other.human.state.role = 'owner'
  assert.deepEqual((await read()).members[0].selfAssignable, duties.roles)
  for (const role of ['admin', 'owner', 'unknown']) {
    other.human.state.teamRoles[externalTeamId] = role
    assert.equal((await put(body(none, duties))).statusCode, 403)
  }
  other.human.state.teamRoles[externalTeamId] = 'member'
  me.human.state.role = 'owner'
  me.human.state.teamRoles[externalTeamId] = 'member'
  assert.equal((await put(body(none, duties))).statusCode, 403)
  me.human.state.teamRoles[externalTeamId] = 'admin'
  me.human.state.active = false
  assert.equal((await put(body(none, duties))).statusCode, 403)
})

requireDb('self-assignment preserves departmental limits and explicit payroll denials', async t => {
  const { db, scope, me, other, app, read, body, put } = await fixture(t)
  const book = await db.payrollBook.create({ data: scope })
  const departmentIds = [randomUUID()]
  await db.payrollBook.update({ where: { id: book.id }, data: { approverLimits: { [me.userId]: departmentIds } } })
  assert.deepEqual((await read()).members[0].selfAssignable, ['setup'])
  assert.equal((await put(body(none, duties))).statusCode, 403)
  assert.equal((await put(body(none, assignment('approver')))).statusCode, 403)
  assert.equal((await put(body(none, setup))).statusCode, 200)
  const retainedBook = await db.payrollBook.findUniqueOrThrow({ where: { id: book.id }, select: { approverLimits: true } })
  assert.deepEqual((retainedBook.approverLimits as Record<string, string[]>)[me.userId], departmentIds)
  assert.equal((await app.inject(base)).statusCode, 403)
  await db.payrollBook.update({ where: { id: book.id }, data: { approverLimits: {} } })
  await createPolicyRule(db, { organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId,
    resourceType: 'finance_payroll_run', action: 'approve', effect: 'deny', createdBy: other.userId,
    bindings: [{ actorType: 'user', actorId: me.userId }] })
  assert.deepEqual((await read()).members[0].selfAssignable, ['manager', 'setup'])
  assert.equal((await put(body(setup, duties))).statusCode, 403)
  assert.equal((await put(body(setup, none))).statusCode, 200)
})

requireDb('one-person payroll uses explicit roles and a dated decision about independent approval', async t => {
  const { other, app, body, put, write } = await fixture(t)
  other.human.state.active = false
  assert.equal((await put(body(none, duties))).statusCode, 200)
  const employerId = await write('/setup', { action: 'employer', country: 'GB', effectiveOn: dates.startOn,
    details: { legalName: 'Sole operator', registration: '', provider: '', bankFormat: '', frequency: 'monthly',
      payDay: 28, monthOffset: 0, weekend: 'previous' } })
  const command = (input: Record<string, unknown>) => write('/commands', input)
  const employeeId = await command({ action: 'employee', employerId, employeeNumber: '01', payslipName: 'Jo' })
  await command({ action: 'terms', employeeId, effectiveOn: dates.startOn, country: 'GB', currency: 'GBP',
    frequency: 'monthly', basePay: '500', jobTitle: 'Clerk' })
  const pay = async (periodId: string) => command({ action: 'entry', periodId, employeeId, version: 1,
    sourceReference: 'Provider statement', lines: [{ kind: 'earning', label: 'Salary', amount: '500.00' }] })
  const old = await command({ action: 'period', employerId, ...dates })
  await pay(old)
  await write('/setup', { action: 'settings', effectiveOn: dates.startOn, expectedRevision: 0,
    settings: { ...defaultPayrollSettings, secondApprover: false } })
  const blocked = await app.inject({ method: 'POST', url: base + '/commands', headers,
    payload: { key: randomUUID(), command: { action: 'approve', periodId: old, version: 2 } } })
  assert.equal(blocked.json().error.code, 'FINANCE_PAYROLL_SECOND_APPROVER')
  assert.equal((await app.inject(base + '/periods/' + old)).json().data.needsOtherApprover, true)
  const periodId = await command({ action: 'period', employerId, currency: 'GBP',
    startOn: '2027-02-01', endOn: '2027-02-28', payOn: '2027-03-05', taxPayOn: '2027-03-05' })
  await pay(periodId)
  await command({ action: 'approve', periodId, version: 2 })
  await command({ action: 'finalize', periodId, version: 3 })
  assert.equal((await app.inject(base + '/periods/' + periodId)).json().data.status, 'finalized')
})

requireDb('a second administrator on the next UOA page and an incomplete page both prevent a self-grant', async t => {
  let malformed = false
  const { db, scope, other, externalTeamId, body, put } = await fixture(t, (page, cursor) => {
    if (malformed) return { data: page.data.slice(0, 1) }
    return { data: cursor ? page.data.slice(1) : page.data.slice(0, 1), total: 2,
      meta: { hasMore: !cursor, nextCursor: cursor ? null : 'next' } }
  })
  other.human.state.teamRoles[externalTeamId] = 'admin'
  assert.equal((await put(body(none, duties))).statusCode, 403)
  malformed = true
  assert.equal((await put(body(none, duties))).statusCode, 503)
  assert.equal(await db.policyRule.count({ where: { organizationId: scope.organizationId, scopeId: scope.teamId } }), 0)
})

requireDb('an unbound installation uses active local team roles for the same self-assignment', async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Local payroll' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const scope = { organizationId: org.id, teamId: team.id }
  const local = (role: 'admin' | 'member') => db.user.create({ data: {
    organizationMembers: { create: { organizationId: org.id, role: 'member' } },
    teamMembers: { create: { teamId: team.id, role } } } })
  const me = await local('admin'), other = await local('member')
  const actor = await admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({ tenant: scope,
    actor: { actorType: 'user', actorId: me.id }, actionContext: { requestId: randomUUID() } }))
  await payrollRoles(db, actor, { ...scope, userId: me.id, previous: none, assignment: duties })
  await db.teamMember.update({ where: { teamId_userId: { teamId: team.id, userId: other.id } }, data: { role: 'admin' } })
  await assert.rejects(payrollRoles(db, actor, { ...scope, userId: me.id, previous: duties, assignment: none }))
})

requireDb('legacy Access clients retain their strict roster shape and their normal delegation rights', async t => {
  const { db, app, scope, me, other, read, body, put } = await fixture(t)
  assert.equal((await app.inject(url)).statusCode, 403)
  for (const action of ['bind', 'view', 'admin'] as const) await createPolicyRule(db, {
    organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId, resourceType: 'finance_payroll_setup',
    action, effect: 'allow', createdBy: other.userId, bindings: [{ actorType: 'user', actorId: me.userId }],
  })
  const legacy = await app.inject(url)
  assert.equal(legacy.statusCode, 200, legacy.body)
  const row = { userId: other.userId, displayName: 'Finance test employee', assignment: none }
  assert.deepEqual(legacy.json().data, { ...scope, available: ['setup'], departments: [], members: [row] })
  const current = await read()
  assert.deepEqual(current.available, ['setup'])
  assert.deepEqual(current.members.find((m: { userId: string }) => m.userId === other.userId), row)
  assert.deepEqual(current.members.find((m: { userId: string }) => m.userId === me.userId).selfAssignable, duties.roles)
  const saved = await put({ ...body(none, setup), userId: other.userId })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.deepEqual(saved.json().data, { ...scope, available: ['setup'], departments: [], members: [] })
})
