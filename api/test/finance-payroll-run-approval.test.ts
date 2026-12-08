import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PAYROLL_REPORTING_TIMEZONE_HEADER } from '@nessie/schemas/finance-payroll-records'
import { payrollRules } from '../src/services/finance-payroll/access.js'
import { base, dates, requireDb, setup } from './finance-payroll.fixture.js'

requireDb('payroll next steps separate preparer, independent approver, viewer and finisher', async t => {
  const f = await setup(t)
  const { periodId, entry } = await f.draft()
  const detail = async () => (await f.app.inject(base + '/periods/' + periodId)).json().data
  const attention = async () => (await f.app.inject(base)).json().data.periods
    .find((p: { id: string }) => p.id === periodId)?.attention
  f.session.actor = await f.addActor(['runView', 'runEdit', 'peopleView'])
  await f.write(entry)
  assert.equal((await detail()).needsOtherApprover, true)
  assert.equal((await detail()).canManageApprovalSettings, false)
  f.session.actor = f.manager
  const prepared = await detail()
  assert.equal(prepared.canApprove, false)
  assert.equal(prepared.needsOtherApprover, true)
  assert.equal(prepared.canManageApprovalSettings, true)
  assert.equal(await attention(), undefined)

  f.session.actor = await f.addActor(['runView'])
  assert.equal((await f.app.inject(base + '/periods/' + periodId)).statusCode, 404)
  assert.equal(await attention(), undefined)
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  assert.equal((await detail()).canManageApprovalSettings, false)
  assert.equal(await attention(), 'approve')
  await f.write({ action: 'approve', periodId, version: 2 })
  assert.equal(await attention(), undefined)

  f.session.actor = f.manager
  assert.equal(await attention(), 'finish')
  await f.write({ action: 'finalize', periodId, version: 3 })
  assert.equal(await attention(), undefined)
  f.session.actor = await f.addActor(['runView'])
  assert.equal((await detail()).status, 'finalized')
})

requireDb('department approvals expose only assigned pay and sign the same version independently', async t => {
  const f = await setup(t)
  const department = await f.db.payrollDepartment.create({ data: { bookId: f.book.id, employerId: f.employerId,
    name: 'Engineering', costCode: 'ENG' } })
  const { periodId, entry } = await f.draft(department.id, f.seed)
  const scoped = await f.addActor(Object.keys(payrollRules) as (keyof typeof payrollRules)[])
  const limit = { bookId: f.book.id, actorId: scoped.actor.actorId }
  await f.db.payrollApproverLimit.create({ data: { ...limit, departmentIds: [department.id] } })
  f.session.actor = scoped
  const url = base + '/periods/' + periodId
  const missingOnly = await f.app.inject(url)
  assert.equal(missingOnly.statusCode, 200, missingOnly.body)
  assert.equal(missingOnly.json().data.outstandingPeople[0].employeeId, entry.employeeId)
  assert.equal((await f.post({ action: 'approve', periodId, version: 1 })).json().error.code, 'FINANCE_PAYROLL_INCOMPLETE')
  await f.seed(entry)
  const outside = await f.seed({ action: 'employee', employerId: f.employerId, employeeNumber: '＝PRIVATE',
    payslipName: 'Private Person' })
  await f.seed({ action: 'terms', employeeId: outside, effectiveOn: dates.startOn, country: 'GB', currency: 'GBP',
    basePay: '2000', frequency: 'monthly', jobTitle: 'Installer' })
  assert.equal((await f.post({ action: 'approve', periodId, version: 2 })).json().error.code, 'FINANCE_PAYROLL_CONFLICT')
  assert.equal((await f.post({ action: 'approve', periodId, version: 3 })).statusCode, 200)
  const incomplete = (await f.app.inject(url)).json().data
  assert.equal(incomplete.version, 3)
  assert.equal(incomplete.status, 'draft')
  await f.seed({ ...entry, employeeId: outside, version: 3, sourceReference: 'PRIVATE' })
  const read = await f.app.inject(url)
  assert.equal(read.statusCode, 200, read.body)
  assert.doesNotMatch(read.body, /PRIVATE/)
  assert.equal(read.json().data.outsideDepartmentCount, 1)
  const home = (await f.app.inject(base)).json().data
  assert.deepEqual(home.allowedCommands, ['approve'])
  assert.equal(home.periods.find((p: { id: string }) => p.id === periodId)?.attention, 'approve')
  assert.equal(home.employees.length, 0)
  assert.doesNotMatch(JSON.stringify(home.periods), /PRIVATE|sourceReference|gross|employeeNumber/)
  assert.equal((await f.app.inject(base + '/people/' + outside + '/country-facts?asOf=' + dates.payOn)).statusCode, 403)
  assert.equal((await f.app.inject(base + '/imports/' + periodId + '/history')).statusCode, 403)
  assert.equal((await f.post({ ...entry, employeeId: outside, version: 4 })).statusCode, 403)
  const command = { action: 'approve' as const, periodId, version: 4 }
  const approvalKey = randomUUID()
  await f.write(command, approvalKey)
  const partial = (await f.app.inject(url)).json().data
  assert.equal(partial.status, 'draft')
  assert.equal(partial.canApprove, false)
  assert.equal((await f.app.inject(base)).json().data.periods[0].attention, undefined)
  await f.db.payrollApproverLimit.update({ where: { bookId_actorId: limit }, data: { departmentIds: [] } })
  assert.equal((await f.app.inject(url)).statusCode, 404)
  assert.equal((await f.post(command, approvalKey)).statusCode, 404)
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  await f.write(command)
  assert.equal((await f.app.inject(url)).json().data.status, 'approved')
  assert.equal((await f.app.inject(base)).json().data.periods[0].attention, undefined)
  f.session.actor = f.manager
  assert.equal((await f.app.inject(base)).json().data.periods[0].attention, 'finish')
  await f.write({ action: 'finalize', version: 5, periodId })
  const stored = await f.db.payrollEntry.findMany({ where: { periodId } })
  const mark = { action: 'markPaid' as const, periodId, version: 6, paymentVersion: 0, paidOn: '2026-12-01',
    paidFrom: 'Current account', entryIds: stored.map(row => row.id), reference: 'Bank batch' }
  await f.write(mark)
  await f.db.payrollApproverLimit.update({ where: { bookId_actorId: limit }, data: { departmentIds: [department.id] } })
  f.session.actor = scoped
  assert.equal((await f.post(mark)).statusCode, 403)
  const restricted = (await f.app.inject(url)).json().data.payments
  assert.equal(restricted.version, null)
  assert.deepEqual(restricted.batches[0].entryIds, stored.filter(row => row.employeeId !== outside).map(row => row.id))
  assert.equal(restricted.batches[0].reference, null)
  assert.equal(restricted.batches[0].paidFrom, null)
})

requireDb('recording selected pay and undoing a batch leave the finalized run intact', async t => {
  const f = await setup(t)
  assert.equal((await f.app.inject(base)).json().data.payment, 'recorded')
  const { periodId, entry } = await f.draft(null, f.seed)
  const path = base + '/periods/' + periodId
  const seeded = await f.seed(entry)
  const anotherEmployee = await f.seed({ action: 'employee', employerId: f.employerId, employeeNumber: 'EMP-43',
    payslipName: 'Jamie Reed' })
  await f.seed({ action: 'terms', employeeId: anotherEmployee, effectiveOn: dates.startOn, country: 'GB', currency: 'GBP',
    frequency: 'monthly', basePay: '2800', jobTitle: 'Welder' })
  const unpaid = await f.seed({ ...entry, employeeId: anotherEmployee, version: 3 })
  const mark = { action: 'markPaid' as const, periodId, version: 6, paymentVersion: 0, entryIds: [seeded],
    paidOn: '2026-12-01', paidFrom: 'Payroll account' }
  const key = randomUUID()
  assert.equal((await f.post({ ...mark, version: 4 }, key)).statusCode, 409)
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  await f.write({ action: 'approve', version: 4, periodId })
  f.session.actor = f.manager
  await f.write({ action: 'finalize', version: 5, periodId })
  assert.equal((await f.post({ ...mark, version: 5 }, key)).statusCode, 409)
  assert.equal((await f.post({ ...mark, paidOn: '9999-01-01' }, key)).statusCode, 400)
  assert.equal((await f.post({ ...mark, entryIds: [randomUUID()] }, key)).statusCode, 400)
  const accountant = await f.addActor(['runView', 'runExport'])
  const anotherTeam = await f.addTeam()
  const outsider = await f.addActor(['runView', 'runEdit'], anotherTeam.id)
  f.session.actor = accountant
  assert.equal((await f.post(mark, key)).statusCode, 403)
  f.session.actor = outsider
  assert.equal((await f.post(mark, key)).statusCode, 404)
  f.session.actor = f.manager
  assert.equal((await f.app.inject(path)).json().data.payments.reportingTimezone, undefined)
  const read = async () => (await f.app.inject({ method: 'GET', url: path,
    headers: { [PAYROLL_REPORTING_TIMEZONE_HEADER]: '1' } })).json().data
  assert.equal((await read()).payments.reportingTimezone, 'UTC')
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T23:30:00Z') })
  assert.equal((await f.post(mark, key)).statusCode, 400)
  await f.db.financeCashBook.create({ data: { organizationId: f.org.id, teamId: f.team.id,
    reportingTimezone: 'Europe/Prague' } })
  assert.equal((await f.post({ ...mark, paidOn: '2026-12-02' }, key)).statusCode, 400)
  const concurrent = await Promise.all([f.post(mark, key), f.post(mark, key)])
  t.mock.timers.reset()
  assert.deepEqual(concurrent.map(response => response.statusCode), [200, 200])
  const partial = await read()
  assert.equal(partial.payments.reportingTimezone, 'Europe/Prague')
  assert.equal(partial.payments.batches[0].paidOn, '2026-12-01')
  assert.deepEqual(partial.payments.batches[0].entryIds, [seeded])
  assert.equal((await f.post({ ...mark, paymentVersion: 1 })).statusCode, 409)
  assert.equal((await f.post({ ...mark, entryIds: [unpaid] })).statusCode, 409)
  const undo = { action: 'undoPayment' as const, periodId, version: 6, paymentVersion: 1,
    batchId: partial.payments.batches[0].id, reason: 'Transfer was returned' }
  const undoKey = randomUUID()
  await f.write(undo, undoKey)
  await f.write(undo, undoKey)
  assert.equal((await f.post({ ...undo, paymentVersion: 2 })).statusCode, 409)
  const reopened = await read()
  assert.equal(reopened.payments.batches[0].undoReason, undo.reason)
  assert.deepEqual(reopened.entries, partial.entries)
  await f.write({ ...mark, paymentVersion: 2, entryIds: [unpaid, seeded] })
  assert.equal(await f.db.payrollMutation.count({ where: { bookId: f.book.id, resultId: periodId,
    action: { in: ['markPaid', 'undoPayment'] } } }), 3)
})

requireDb('ordinary approval requires every eligible employee or an independently reviewed exclusion', async t => {
  const f = await setup(t)
  const term = { action: 'terms', effectiveOn: dates.startOn, currency: 'GBP', country: 'GB',
    jobTitle: 'Clerk', frequency: 'monthly', basePay: '100' } as const
  const hire = async (employeeNumber: string, employerId = f.employerId) =>
    f.seed({ action: 'employee', employerId, employeeNumber, payslipName: 'Alex Reed' })
  const other = await f.db.payrollEmployer.create({ data: { bookId: f.book.id, country: 'GB' } })
  await f.seed({ ...term, employeeId: await hire('Other employer', other.id) })
  await f.seed({ ...term, employeeId: await hire('Next month'), effectiveOn: '2027-02-01' })
  const euro = await hire('Now paid in EUR')
  await f.seed({ ...term, employeeId: euro })
  await f.seed({ ...term, employeeId: euro, currency: 'EUR', effectiveOn: '2027-01-15' })
  const absent = await hire('EMP-24')
  const termId = await f.seed({ ...term, employeeId: absent, effectiveOn: dates.startOn })
  const { periodId, entry } = await f.draft(null, f.seed)
  await f.seed(entry)
  const approve = (version: number) => f.post({ action: 'approve', periodId, version })
  const read = async () => (await f.app.inject(base + '/periods/' + periodId)).json().data
  const initial = await read()
  assert.deepEqual(initial.outstandingPeople.map((p: { employeeId: string }) => p.employeeId), [absent])
  assert.equal(initial.canApprove, false)
  assert.equal((await approve(2)).json().error.code, 'FINANCE_PAYROLL_INCOMPLETE')
  const participation = { action: 'participation', periodId, employeeId: absent, termId } as const
  const exclude = { ...participation, version: 2, excluded: true, category: 'later', reason: 'Paid on the separate weekly schedule' } as const
  const concurrent = await Promise.all([f.post(exclude), f.post(exclude)])
  assert.deepEqual(concurrent.map(r => r.statusCode).sort(), [200,409])
  assert.equal((await approve(3)).json().error.code, 'FINANCE_PAYROLL_SECOND_APPROVER')
  assert.equal((await f.post({ ...entry, employeeId: absent, version: 3 })).statusCode, 409)
  await f.write({ ...participation, excluded: false, version: 3, reason: 'Schedule corrected' })
  const restored = await read()
  assert.deepEqual(restored.participationHistory.map((e: { version: number }) => e.version), [3,4])
  assert.equal(restored.outstandingPeople.length, 1)
  await f.write({ ...exclude, version: 4 })
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  assert.equal((await approve(5)).statusCode, 200)
  f.session.actor = f.manager
  await f.write({ action: 'finalize', periodId, version: 6 })
  assert.equal((await read()).participationHistory.at(-1).reason, exclude.reason)
  const correct = await f.write({ action: 'correct', periodId, version: 7, reason: 'Adjust overtime' })
  await f.write({ ...entry, periodId: correct, version: 1 })
  assert.equal((await f.post({ ...exclude, periodId: correct })).statusCode, 409)
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  await f.write({ action: 'approve', periodId: correct, version: 2 })
})
