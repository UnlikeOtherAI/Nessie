import assert from 'node:assert/strict'
import { base, dates, requireDb, setup } from './finance-payroll-records.fixture.js'
requireDb('historical term correction preserves sealed pay and requires an explicit adjustment', async t => {
  const f = await setup(t), { periodId, entry, termId, employeeId } = await f.draft()
  const approver = await f.addActor(['runView', 'runApprove'])
  const slipUrl = base + '/payslips/' + await f.write(entry)
  const original = { action: 'terms', employeeId, effectiveOn: dates.startOn, jobTitle: 'Welder',
    country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: '5400', reason: 'Wrong pay recorded' } as const
  const correction = { ...original, replacesTermId: termId, effectiveOn: '2026-12-31' }
  f.session.actor = approver
  await f.write({ action: 'approve', periodId, version: 2 })
  f.session.actor = f.manager
  assert.equal((await f.post(correction)).statusCode, 409)
  await f.write({ action: 'finalize', periodId, version: 3 })
  const slip = await f.app.inject(slipUrl)
  assert.equal(slip.statusCode, 200)
  const impact = (id: string) => base + '/people/' + employeeId + '/terms/' + id + '/impact'
  const preview = await f.app.inject(impact(termId) + '?effectiveOn=' + correction.effectiveOn)
  assert.deepEqual(preview.json().data.periods.map((p: { id: string }) => p.id), [periodId])
  const future = await f.write({ action: 'period', employerId: f.employerId, ...dates, startOn: '2027-02-01',
    endOn: '2027-02-28', payOn: '2027-03-01' })
  await f.write({ ...entry, periodId: future })
  const replacement = await f.write(correction)
  assert.equal((await f.post(correction)).statusCode, 409)
  assert.equal((await f.app.inject(slipUrl)).body, slip.body)
  const draft = (await f.app.inject(base + '/periods/' + future)).json().data
  assert.deepEqual(draft.staleTermEmployeeIds, [employeeId])
  await f.write({ ...entry, periodId: future, version: draft.version })
  assert.deepEqual((await f.app.inject(base + '/periods/' + future)).json().data.staleTermEmployeeIds, [])
  const before = await f.app.inject(impact(replacement))
  assert.equal(before.json().data.periods[0].id, periodId)
  assert.equal(before.json().data.periods[0].correctionId, null)
  assert.equal(await f.db.payrollPeriod.count({ where: { correctsPeriodId: periodId } }), 0)
  const prepare = { action: 'prepareTermCorrection', periodId, employeeId, termId: replacement, version: 4 } as const
  f.session.actor = await f.addActor(['peopleView', 'runView'])
  assert.equal((await f.post(prepare)).statusCode, 403)
  const sibling = await f.addActor(['runView', 'peopleView'], (await f.addTeam()).id)
  f.session.actor = sibling
  assert.equal((await f.app.inject(impact(replacement))).statusCode, 404)
  f.session.actor = f.manager
  const adjustment = await f.write(prepare)
  assert.equal(await f.write(prepare), adjustment)
  assert.equal((await f.app.inject(impact(replacement))).json().data.periods[0].correctionId, adjustment)
  assert.equal(await f.db.payrollEntry.count({ where: { periodId: adjustment } }), 0)
  assert.equal((await f.app.inject(slipUrl)).body, slip.body)
})
