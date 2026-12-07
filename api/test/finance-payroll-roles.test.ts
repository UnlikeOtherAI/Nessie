import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { payrollPermissions } from '../src/services/finance-payroll/access.js'
import { approvalLimits } from '../src/services/payroll-setup/approvals.js'
import { payrollRoles } from '../src/services/payroll-setup/roles.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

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
  const userId = member.actor.actorId
  const book = await db.payrollBook.create({ data: scope })
  const employer = await db.payrollEmployer.create({ data: { bookId: book.id, country: 'GB' } })
  const department = await db.payrollDepartment.create({ data: { bookId: book.id, employerId: employer.id, name: 'Sales', costCode: 'S' } })
  const none = { role: null, departmentIds: null }
  const limited = { role: 'approver' as const, departmentIds: [department.id] }
  const change = { ...scope, userId, previous: none, assignment: limited }
  await assert.rejects(payrollRoles(db, member, change))
  await assert.rejects(payrollRoles(db, admin, { ...change, userId: outsider.actor.actorId }))
  await assert.rejects(payrollRoles(db, admin, { ...change, assignment: { ...limited, departmentIds: [randomUUID()] } }))
  assert.deepEqual([...(await payrollPermissions(db, admin))], [])
  await payrollRoles(db, admin, change)
  assert.deepEqual([...(await payrollPermissions(db, member))].sort(), ['runApprove', 'runView'])
  assert.deepEqual(await approvalLimits(db, scope, userId), [department.id])
  await assert.rejects(payrollRoles(db, admin, change))
  await createPolicyRule(db, { organizationId: organization.id, scope: 'team', scopeId: team.id,
    resourceType: 'finance_payroll_run', action: 'view', effect: 'allow', createdBy: admin.actor.actorId,
    bindings: [{ actorType: 'user', actorId: userId }] })
  await payrollRoles(db, admin, { ...change, previous: limited, assignment: none })
  assert.deepEqual([...(await payrollPermissions(db, member))], ['runView'])
  assert.deepEqual(await approvalLimits(db, scope, userId), [])
  await db.user.update({ where: { id: admin.actor.actorId }, data: { superAdmin: false } })
  await assert.rejects(payrollRoles(db, admin, change))
})
