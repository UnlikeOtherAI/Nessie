import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { readTime } from '../src/services/payroll-time/read.js'
import { writeTime } from '../src/services/payroll-time/write.js'

test('time reads and edits respect employer, dated department, hourly terms and employee subject', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Time scope' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const scope = { organizationId: org.id, teamId: team.id }
  const bookId = (await db.payrollBook.create({ data: scope })).id
  const employer = () => db.payrollEmployer.create({ data: { bookId, country: 'GB' } })
  const [a, b] = await Promise.all([employer(), employer()])
  const date = (day: number) => new Date(Date.UTC(2027, 0, day))
  const period = (employerId: string) => db.payrollPeriod.create({ data: {
    bookId, employerId, currency: 'GBP', startOn: date(1), endOn: date(31), payOn: date(31),
  } })
  const [apr, bpr] = await Promise.all([period(a.id), period(b.id)])
  const department = await db.payrollDepartment.create({ data: { bookId, employerId: a.id, costCode: '01', name: 'Studio' } })
  const person = (employerId: string, uoaSubject: string) => db.payrollEmployee.create({ data: {
    employerId, bookId, uoaSubject, employeeNumber: randomUUID(),
  } })
  const [me, other] = await Promise.all([person(a.id, 'employee'), person(b.id, 'other')])
  const term = async (employeeId: string, day: number, departmentId: string | null, hourly: boolean) => {
    const row = await db.payrollTerm.create({ data: { bookId, employeeId, effectiveOn: date(day), departmentId,
      jobTitle: 'Designer', country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: '20' } })
    if (hourly) await db.payrollTimeRate.create({ data: { bookId, employeeId, termId: row.id, rates: { normal: '20', extra: [] } } })
    return row.id
  }
  const studio = await term(me.id, 1, department.id, true)
  await term(me.id, 15, null, false)
  await term(other.id, 1, null, true)
  const viewer = { scope, manager: true, actorId: randomUUID(), check: async () => {} }
  const own = { ...viewer, manager: false, actorId: randomUUID(), subject: 'employee' }
  const hours = { action: 'hours' as const, employeeId: me.id, periodId: apr.id, version: 1,
    hours: { normalHours: '2', extraHours: [] }, date: '2027-01-07' }
  const page = await readTime(db, own, {})
  assert.deepEqual(page.periods.map(p => p.id), [apr.id])
  assert.deepEqual(page.people.map(p => p.id), [me.id])
  await assert.rejects(readTime(db, own, { period: bpr.id }), /not_found/)
  await assert.rejects(writeTime(db, own, randomUUID(), { ...hours, periodId: bpr.id }), /not_found/)
  await assert.rejects(writeTime(db, own, randomUUID(), { ...hours, employeeId: other.id }), /not_found/)
  await assert.rejects(writeTime(db, own, randomUUID(), { ...hours, date: '2027-01-18' }), /invalid/)
  await writeTime(db, own, randomUUID(), hours)
  await writeTime(db, own, randomUUID(), { action: 'confirm', employeeId: me.id, periodId: apr.id, version: 2 })
  await assert.rejects(writeTime(db, viewer, randomUUID(), {
    action: 'prepare', employeeId: me.id, periodId: apr.id, version: 3,
  }), /time_department_change/)
  assert.equal(await db.payrollEntry.count({ where: { periodId: apr.id, employeeId: me.id } }), 0)
  await db.payrollBook.update({ where: { id: bookId }, data: { approverLimits: { [viewer.actorId]: [department.id] } } })
  const limited = await readTime(db, viewer, {})
  assert.equal(limited.manager, false)
  assert.deepEqual(limited.periods.map(p => p.id), [apr.id])
  assert.deepEqual(limited.people[0]?.terms.map(t => [t.id, t.until]), [[studio, '2027-01-15']])
  assert.deepEqual(limited.people[0]?.days.map(d => d.state), ['confirmed'])
  await assert.rejects(readTime(db, viewer, { person: other.id }), /not_found/)
  await assert.rejects(writeTime(db, viewer, randomUUID(), {
    action: 'prepare', employeeId: me.id, periodId: apr.id, version: 3,
  }), /POLICY_DENIED/)
})
