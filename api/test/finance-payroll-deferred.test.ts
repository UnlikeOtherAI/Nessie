import assert from 'node:assert/strict'
import { deferredPayroll } from '../src/services/finance-payroll/deferred.js'
import { base, dates, requireDb, setup } from './finance-payroll.fixture.js'

requireDb('a deferred worker is paid in a second ordinary run without repeating issued pay', async t => {
  const f = await setup(t)
  const { employerId } = f
  const worker = await f.seed({ action: 'employee', employerId, employeeNumber: '24', payslipName: 'Marek Novák' })
  const termId = await f.seed({ action: 'terms', employeeId: worker, country: 'GB', jobTitle: 'Operator',
    effectiveOn: '2027-01-10', currency: 'GBP', frequency: 'monthly', basePay: '100' })
  const { periodId, entry, employeeId: paid } = await f.draft(null, f.seed)
  await f.seed(entry)
  await f.seed({ ...entry, version: 2, employeeId: worker })
  const read = async (id: string) => {
    const result = await f.app.inject(base + '/periods/' + id)
    assert.equal(result.statusCode, 200, result.body)
    return result.json().data
  }
  const home = async () => (await f.app.inject(base)).json().data
  const overlap = await f.seed({ action: 'period', employerId, ...dates, startOn: '2027-01-02' })
  const ids = (rows: { employeeId: string }[]) => rows.map(row => row.employeeId)
  const firstReview = await read(overlap)
  assert.deepEqual(new Set(ids(firstReview.outstandingPeople)), new Set([worker, paid]))
  assert.deepEqual(new Set(ids(firstReview.overlappingPay)), new Set([worker, paid]))
  assert.ok(firstReview.overlappingPay.every((e: { periodId: string }) => e.periodId === periodId))
  const exclude = { action: 'participation', periodId, version: 3, employeeId: worker, termId,
    excluded: true, category: 'later', reason: 'Provider statement follows next week' } as const
  await f.write(exclude)
  const remaining = await f.db.payrollEntry.findMany({ where: { periodId }, select: { employeeId: true } })
  assert.deepEqual(ids(remaining), [paid])
  const approver = await f.addActor(['runView', 'runApprove'])
  f.session.actor = approver
  assert.deepEqual((await read(overlap)).overlappingPay, [])
  await f.write({ action: 'approve', periodId, version: 4 })
  await f.seed({ action: 'finalize', periodId, version: 5 })
  f.session.actor = f.manager
  const [overlapping, original, afterExclusion] = await Promise.all([read(overlap), read(periodId), home()])
  assert.deepEqual(new Set(ids(overlapping.outstandingPeople)), new Set([worker, paid]))
  assert.equal(original.excludedPeople[0].payslipName, 'Marek Novák')
  assert.equal(original.participationHistory[0].category, 'later')
  assert.equal(afterExclusion.deferredPeople[0].employeeId, worker)
  assert.equal((await f.post({ action: 'period', employerId, ...dates })).statusCode, 409)
  const next = await f.write({ action: 'period', employerId, ...dates, payOn: '2027-02-15', taxPayOn: '2027-02-15',
    deferredFrom: { periodId, employeeId: worker } })
  assert.deepEqual(ids((await read(next)).outstandingPeople), [worker])
  assert.equal((await f.post({ ...entry, periodId: next, employeeId: paid })).statusCode, 409)
  await f.seed({ ...entry, periodId: next, employeeId: worker })
  assert.equal((await deferredPayroll(f.db, f.book.id)).length, 1)
  f.session.actor = approver
  await f.write({ action: 'approve', periodId: next, version: 2 })
  await f.seed({ action: 'finalize', periodId: next, version: 3 })
  f.session.actor = f.manager
  const [afterPayment, issued, frozen] = await Promise.all([home(), read(next), read(periodId)])
  assert.deepEqual(afterPayment.deferredPeople, [])
  assert.equal(issued.entries[0].payslipName, 'Marek Novák')
  assert.deepEqual(frozen.excludedPeople, original.excludedPeople)
})
