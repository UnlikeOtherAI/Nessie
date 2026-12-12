import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PayrollDetailSchema } from '@nessie/schemas/finance-payroll-records'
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
  assert.ok(overlapping.overlappingPay.some((p: { employeeId: string; reserved?: boolean; periodId: string }) =>
    p.employeeId === worker && p.reserved && p.periodId === periodId))
  assert.equal((await f.post({ ...entry, periodId: overlap, employeeId: worker })).statusCode, 409)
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

async function recordedOverlap(t: TestContext) {
  const f = await setup(t)
  const { periodId, employeeId, termId, entry } = await f.draft(null, f.seed)
  const other = await f.seed({ action: 'period', employerId: f.employerId, ...dates,
    startOn: '2027-01-22', endOn: '2027-02-04', payOn: '2027-02-10' })
  // These records can already coexist: the overlapping run entered its pay before the deferral was finalized.
  const partialId = await f.seed({ ...entry, periodId: other, lines: [{ kind: 'earning', label: 'January shifts', amount: '40' }] })
  await f.write({ action: 'participation', version: 1, periodId, employeeId, termId, excluded: true,
    category: 'later', reason: 'Waiting for January timesheets' })
  const approver = await f.addActor(['runView', 'runApprove'])
  f.session.actor = approver
  await f.write({ action: 'approve', periodId, version: 2 })
  await f.seed({ action: 'finalize', periodId, version: 3 })
  f.session.actor = f.manager
  const follow = await f.seed({ action: 'period', employerId: f.employerId, ...dates,
    deferredFrom: { periodId, employeeId } })
  const review = { periodId, entryIds: [partialId] }
  const read = async (id: string) => {
    const r = await f.app.inject(base + '/periods/' + id)
    assert.equal(r.statusCode, 200, r.body)
    return PayrollDetailSchema.parse(r.json().data)
  }
  const debt = () => deferredPayroll(f.db, f.book.id, periodId)
  const sealOther = async () => {
    await f.seed({ action: 'approve', periodId: other, version: 2 })
    await f.seed({ action: 'finalize', periodId: other, version: 3 })
  }
  return { f, periodId, other, employeeId, termId, follow, review, entry, read, approver, debt, sealOther }
}

requireDb('a partial overlapping payslip requires reviewed evidence and independent approval for the balance', async t => {
  const { f, periodId, other, employeeId, follow, review, entry, read, approver, debt, sealOther } =
    await recordedOverlap(t)
  const balance = { ...entry, periodId: follow, lines: [{ kind: 'earning' as const, label: 'January balance', amount: '60' }],
    sourceReference: 'January timesheet less shifts already issued', reviewedPay: review }
  assert.deepEqual((await read(follow)).overlapReviews, [])
  assert.equal((await f.post(balance)).statusCode, 409)
  await sealOther()
  assert.equal((await debt()).length, 1)
  const issued = await read(other)
  const original = await read(periodId)
  assert.deepEqual((await read(follow)).overlapReviews, [{ employeeId, ...review }])
  assert.equal((await f.post({ ...balance, reviewedPay: undefined })).statusCode, 409)
  assert.equal((await f.post({ ...balance, reviewedPay: { ...review, entryIds: [randomUUID()] } })).statusCode, 409)
  const competing = await Promise.all([f.post(balance), f.post(balance)])
  assert.deepEqual(competing.map(r => r.statusCode).sort(), [200, 409])
  assert.equal((await f.post({ action: 'approve', periodId: follow, version: 2 })).json().error.code,
    'FINANCE_PAYROLL_SECOND_APPROVER')
  f.session.actor = approver
  await f.write({ action: 'approve', periodId: follow, version: 2 })
  assert.equal((await debt()).length, 1)
  await f.seed({ action: 'finalize', periodId: follow, version: 3 })
  f.session.actor = f.manager
  const finished = await read(follow)
  assert.equal(finished.entries[0]?.gross, '60.00')
  assert.deepEqual(finished.entries[0]?.source, { kind: 'staff_entered', reviewedPay: review })
  assert.deepEqual(await debt(), [])
  assert.deepEqual((await read(other)).entries, issued.entries)
  assert.deepEqual((await read(periodId)).participationHistory, original.participationHistory)
})

requireDb('a reviewed no-balance exclusion clears only when the exact follow-up finishes', async t => {
  const { f, periodId, employeeId, termId, follow, review, read, approver, debt, sealOther } = await recordedOverlap(t)
  await sealOther()
  const covered = { action: 'participation', periodId: follow, version: 1, employeeId, termId, excluded: true,
    category: 'notOwed', reason: 'Provider confirms these were all January shifts', reviewedPay: review } as const
  assert.equal((await f.post({ ...covered, reviewedPay: { ...review, periodId: follow } })).statusCode, 409)
  assert.equal((await f.post({ ...covered, category: 'later' })).statusCode, 409)
  await f.write(covered)
  await f.write({ action: 'participation', periodId: follow, version: 2, employeeId, termId, excluded: false,
    reason: 'Check the dates once more' })
  assert.equal((await f.post(covered)).statusCode, 409)
  f.session.actor = approver
  assert.equal((await f.post({ action: 'approve', periodId: follow, version: 3 })).json().error.code,
    'FINANCE_PAYROLL_INCOMPLETE')
  f.session.actor = f.manager
  await f.write({ ...covered, version: 3 })
  f.session.actor = approver
  await f.write({ action: 'approve', periodId: follow, version: 4 })
  assert.equal((await debt()).length, 1)
  await f.seed({ action: 'finalize', periodId: follow, version: 5 })
  f.session.actor = f.manager
  assert.deepEqual(await debt(), [])
  const finished = await read(follow)
  assert.deepEqual(finished.entries, [])
  assert.deepEqual(finished.participationHistory.at(-1)?.reviewedPay, review)
  assert.equal((await read(periodId)).participationHistory[0]?.category, 'later')
})

requireDb('a deferred worker reserves only their own work dates and employer', async t => {
  const f = await setup(t)
  const { periodId, employeeId, termId, entry } = await f.draft(null, f.seed)
  await f.write({ action: 'participation', version: 1, periodId, employeeId, termId, excluded: true,
    category: 'later', reason: 'Awaiting confirmed hours' })
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  await f.write({ action: 'approve', periodId, version: 2 })
  await f.seed({ action: 'finalize', periodId, version: 3 })
  f.session.actor = f.manager
  const employer = await f.db.payrollEmployer.create({ data: { bookId: f.book.id, country: 'GB', versions: {
    create: { effectiveOn: new Date('2026-01-01'), revision: 1,
      details: { legalName: 'Second employer', registration: '', provider: '', bankFormat: '',
        frequency: 'monthly', payDay: 31, monthOffset: 0, weekend: 'previous' } },
  } } })
  const payAnother = async (employerId: string, employeeNumber: string) => {
    const otherWorker = await f.seed({ action: 'employee', employerId, employeeNumber, payslipName: 'Rowan Reed' })
    await f.seed({ action: 'terms', employeeId: otherWorker, country: 'GB', effectiveOn: dates.startOn,
      jobTitle: 'Operator', currency: 'GBP', frequency: 'monthly', basePay: '100' })
    const run = await f.seed({ action: 'period', employerId, ...dates, startOn: dates.endOn, endOn: '2027-02-06' })
    await f.seed({ ...entry, periodId: run, employeeId: otherWorker })
    return run
  }
  const run = await payAnother(f.employerId, 'EMP-43')
  await payAnother(employer.id, 'EMP-42')
  assert.equal((await f.post({ ...entry, periodId: run, version: 2 })).statusCode, 409)
  const next = await f.seed({ action: 'period', employerId: f.employerId, ...dates,
    startOn: '2027-02-01', endOn: '2027-02-28' })
  await f.seed({ ...entry, periodId: next })
  assert.deepEqual((await deferredPayroll(f.db, f.book.id)).map(p => p.employeeId), [employeeId])
})

requireDb('an issued adjustment invalidates the reviewed balance before approval', async t => {
  const { f, other, follow, review, entry, read, approver, sealOther } = await recordedOverlap(t)
  await sealOther()
  const balance = { ...entry, periodId: follow, reviewedPay: review,
    lines: [{ kind: 'earning' as const, label: 'Balance', amount: '60' }] }
  await f.write(balance)
  const correction = await f.seed({ action: 'correct', periodId: other, version: 4, reason: 'Additional January shift' })
  const adjustmentId = await f.seed({ ...entry, periodId: correction,
    lines: [{ kind: 'earning', label: 'Extra shift', amount: '10' }] })
  await f.seed({ action: 'approve', periodId: correction, version: 2 })
  await f.seed({ action: 'finalize', periodId: correction, version: 3 })
  f.session.actor = approver
  assert.equal((await f.post({ action: 'approve', periodId: follow, version: 2 })).statusCode, 409)
  f.session.actor = f.manager
  const current = { ...review, entryIds: [...review.entryIds, adjustmentId] }
  assert.deepEqual((await read(follow)).overlapReviews?.[0]?.entryIds, current.entryIds)
  await f.write({ ...balance, version: 2, reviewedPay: current,
    lines: [{ kind: 'earning', label: 'Revised balance', amount: '50' }] })
  f.session.actor = approver
  await f.write({ action: 'approve', periodId: follow, version: 3 })
})
