import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PayrollRequestSchema } from '@nessie/schemas/finance-payroll-records'
import { choicesSchema } from '@nessie/schemas/payroll-import'
import { planImport } from '../src/services/payroll-import/preview.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { payrollRules } from '../src/services/finance-payroll/access.js'
import { nextPayrollPeriod } from '../src/services/payroll-setup/schedule.js'
import { hasOwnPayrollSlips, listOwnPayrollSlips, readOwnPayrollSlip } from '../src/services/finance-payroll/own.js'
import { payrollAmounts } from '../src/services/finance-payroll/records.js'
import { saveCalculatedPayrollEntry } from '../src/services/finance-payroll/command.js'
import { base, dates, lines, requireDb, setup } from './finance-payroll-records.fixture.js'

test('gross, net, refunds and employer liabilities retain currency precision', () => {
  const totals = payrollAmounts('GBP', [...lines], false)
  assert.equal(totals.gross, '9007199254740993.15')
  assert.equal(totals.net, '9007199254740993.05')
  assert.equal(totals.employerLiability, '0.25')
  assert.equal(payrollAmounts('KWD', [{ ...lines[0], amount: '0.123' }], false).net, '0.123')
  assert.throws(() => payrollAmounts('JPY', [{ ...lines[0], amount: '1.01' }], false))
  assert.throws(() => payrollAmounts('GBP', [{ ...lines[0], amount: '-2' }], false))
  assert.equal(payrollAmounts('PLN', [{ ...lines[1], amount: '-0.45' }], false).net, '0.45')
  assert.equal(payrollAmounts('EUR', [{ ...lines[0], amount: '-100.05' }], true).net, '-100.05')
  assert.equal(PayrollRequestSchema.safeParse({ key: randomUUID(), command: { action: 'employee',
    employeeNumber: 'X', displayName: 'Untrusted copy' } }).success, false)
})

test('pay schedule suggestions observe revisions, month ends and weekend bank dates', () => {
  const employerId = randomUUID()
  const version = { employerId, effectiveOn: new Date('2026-01-01'), revision: 1, details: {
    legalName: 'Employer', registration: '', provider: '', bankFormat: '', frequency: 'monthly', payDay: 31,
    monthOffset: 1, weekend: 'previous' } }
  assert.deepEqual(nextPayrollPeriod([version], new Date('2026-12-31'), new Date('2027-01-01')),
    { startOn: '2027-01-01', endOn: '2027-01-31', payOn: '2027-02-26', regularPayOn: '2027-02-28' })
  assert.deepEqual(nextPayrollPeriod([{ ...version, effectiveOn: new Date('2026-12-07'),
    details: { ...version.details, payDay: 1, monthOffset: 0 } }], undefined, new Date('2026-12-07')),
    { startOn: '2027-01-01', endOn: '2027-01-31', payOn: '2027-01-01', regularPayOn: '2027-01-01' })
  const changed = { ...version, revision: 2, effectiveOn: new Date('2027-02-01'),
    details: { ...version.details, payDay: 6, weekend: 'next' } }
  assert.deepEqual(nextPayrollPeriod([version, changed], new Date('2026-12-31'), new Date('2027-01-01')),
    { startOn: '2027-01-01', endOn: '2027-01-31', payOn: '2027-02-08', regularPayOn: '2027-02-06' })
  assert.deepEqual(nextPayrollPeriod([{ ...version, details: { ...version.details, frequency: 'weekly',
    payDay: 7, monthOffset: 0 } }], undefined, new Date('2026-09-04')),
    { startOn: '2026-08-31', endOn: '2026-09-06', payOn: '2026-09-04', regularPayOn: '2026-09-06' })
})

requireDb('run review pins dated regular items and flags net changes or added lines against a finished run', async t => {
  const f = await setup(t)
  const { employeeId, periodId, entry } = await f.draft(null, f.seed)
  const money = (amount: string) => [{ kind: 'earning' as const, label: 'Base', amount }]
  await f.seed({ ...entry, lines: money('2000') })
  await f.seed({ action: 'approve', version: 2, periodId })
  await f.seed({ action: 'finalize', version: 3, periodId })
  const settings = { secondApprover: true, differencePercent: 10, regularItems: [{ kind: 'earning', name: 'Bonus' }] }
  await f.db.payrollSetupVersion.create({ data: { bookId: f.book.id, revision: 1,
    effectiveOn: new Date('2027-03-01'), settings } })
  const next = await f.seed({ action: 'period', employerId: f.employerId, startOn: '2027-02-01',
    endOn: '2027-02-28', payOn: '2027-03-05', taxPayOn: '2027-03-06', currency: 'GBP' })
  await f.db.payrollSetupVersion.create({ data: { bookId: f.book.id, revision: 2,
    effectiveOn: new Date('2027-03-01'), settings: { ...settings, differencePercent: 50, regularItems: [] } } })
  const read = async () => (await f.app.inject(base + '/periods/' + next)).json().data
  await f.seed({ ...entry, periodId: next, version: 1, lines: money('2200') })
  const exact = await read()
  assert.deepEqual(exact.differences, [])
  assert.deepEqual(exact.regularItems, settings.regularItems)
  assert.equal(exact.differencePercent, 10)
  await f.seed({ ...entry, periodId: next, version: 2, lines: money('2200.01') })
  assert.deepEqual((await read()).differences, [{ employeeId, previousNet: '2000.00', difference: '200.01',
    previousEndOn: dates.endOn, added: [], removed: [] }])
  await f.seed({ ...entry, periodId: next, version: 3, lines: [{ ...money('2000')[0]!, label: 'Bonus' }] })
  assert.deepEqual((await read()).differences[0].removed, ['Base'])
  assert.deepEqual((await read()).differences[0].added, ['Bonus'])
})

test('people import preview binds the chosen team subject to a new row and its confirmation token', () => {
  const employerId = randomUUID()
  const table = { hash: 'ab'.repeat(32), columns: ['Pay number'], rows: [['IMPORT-01']] }
  const context = { employerId, country: 'GB', people: [], target: 'people', currency: null, version: 0 }
  const choices = choicesSchema.parse({ employerId, mapping: ['number'], total: null,
    decisions: [{ row: 2, create: true, payslipName: 'Payroll name', uoaSubject: 'selected-subject' }] })
  const matched = planImport(table, choices, context)
  assert.equal(matched.planned[0]?.uoaSubject, 'selected-subject')
  assert.ok(matched.preview.token)
  assert.equal(matched.planned[0]?.payslipName, 'Payroll name')
  const existingLink = planImport(table, choices, { ...context, people: [{ id: randomUUID(), number: 'OTH-01',
    uoaSubject: 'selected-subject', eligible: true, termDates: [] }] })
  assert.equal(existingLink.preview.rows[0]?.status, 'memberInUse')
  assert.equal(existingLink.preview.token, null)
  const repeatedLink = planImport({ ...table, rows: [...table.rows, ['IMPORT-02']] }, { ...choices,
    decisions: [...choices.decisions, { ...choices.decisions[0]!, row: 3 }] }, context)
  assert.deepEqual(repeatedLink.preview.rows.map(row => row.status), ['memberInUse', 'memberInUse'])
  assert.equal(repeatedLink.preview.token, null)
  const unnamed = planImport(table, { ...choices, decisions: [{ row: 2, create: true }] }, context)
  assert.equal(unnamed.preview.rows[0]?.status, 'missingName')
  assert.equal(unnamed.preview.token, null)
  const unlinked = { ...choices, decisions: [{ row: 2, create: true, payslipName: 'Payroll name' }] }
  assert.notEqual(matched.preview.token, planImport(table, unlinked, context).preview.token)
  for (const patch of [{ skip: true }, { create: false }, { employee: randomUUID() }])
    assert.equal(choicesSchema.safeParse({ ...choices, decisions: [{ ...choices.decisions[0], ...patch }] }).success, false)
  assert.throws(() => planImport(table, choices, { ...context, target: randomUUID() }))
})

requireDb('people imports match pay numbers within one employer and can be undone', async t => {
  const f = await setup(t)
  const { employeeId } = await f.draft(null, f.seed)
  const original = await f.db.payrollEmployee.findUniqueOrThrow({ where: { id: employeeId } })
  const other = await f.db.payrollEmployer.create({ data: { bookId: f.book.id, country: 'GB' } })
  const post = (step: string, data: object) => f.app.inject({ method: 'POST', url: base + '/imports/people/' + step,
    payload: data, headers: { origin: 'https://test.nessie.test' } })
  const source = { name: 'staff.csv', bytes: Buffer.from('Pay number,Job title,Country,Currency,Frequency,Base pay,Effective date,Name on payslips\n' +
    'EMP-42,Welder,GB,GBP,monthly,1500,2027-03-01,Welder One').toString('base64') }
  const inspected = await post('inspect', { source, employerId: other.id })
  assert.equal(inspected.statusCode, 200, inspected.body)
  const inspection = inspected.json().data
  assert.deepEqual(inspection.people, [])
  const choices = { employerId: other.id, mapping: inspection.mapping, total: null,
    decisions: [{ row: 2, create: true }] }
  const foreignChoice = { ...choices, decisions: [{ row: 2, create: true, uoaSubject: 'foreign-team-subject' }] }
  assert.equal((await post('check', { source, choices: foreignChoice })).statusCode, 404)
  const preview = (await post('check', { source, choices })).json().data
  assert.equal(preview.rows[0].status, 'create')
  const key = randomUUID()
  assert.equal((await post('apply', { source, choices: foreignChoice, token: preview.token, key })).statusCode, 404)
  assert.equal(await f.db.payrollEmployee.count({ where: { bookId: f.book.id, employerId: other.id } }), 0)
  const applied = await post('apply', { source, choices, token: preview.token, key })
  assert.equal(applied.statusCode, 200, applied.body)
  assert.equal(await f.db.payrollEmployee.count({ where: { bookId: f.book.id, employeeNumber: 'EMP-42' } }), 2)
  assert.equal((await f.db.payrollEmployee.findFirstOrThrow({ where: { bookId: f.book.id, employerId: other.id,
    employeeNumber: 'EMP-42' } })).payslipName, 'Welder One')
  const existing = (await post('inspect', { source, employerId: f.employerId })).json().data
  assert.deepEqual(existing.people, [{ id: employeeId, number: 'EMP-42' }])
  assert.equal(existing.duplicate, null)
  const otherChoices = { ...choices, employerId: f.employerId, decisions: [] }
  const second = (await post('check', { source, choices: otherChoices })).json().data
  assert.equal(second.rows[0].status, 'ready')
  const secondId = randomUUID()
  const added = await post('apply', { source, choices: otherChoices, token: second.token, key: secondId })
  assert.equal(added.statusCode, 200, added.body)
  assert.equal((await f.db.payrollEmployee.findUniqueOrThrow({ where: { id: employeeId } })).payslipName, original.payslipName)
  const historyPath = base + '/imports/people/history'
  const list = async () => (await f.app.inject(historyPath)).json().data as
    { id: string; undone: boolean; canUndo: boolean; undoBlocked?: string }[]
  assert.equal((await list()).find(row => row.id === key)?.canUndo, true)
  assert.deepEqual((await f.app.inject(historyPath + '?id=' + key)).json().data.source, source)
  const periodId = await f.seed({ action: 'period', employerId: f.employerId, startOn: '2027-03-01',
    endOn: '2027-03-31', payOn: '2027-04-05', taxPayOn: '2027-04-06', currency: 'GBP' })
  await f.seed({ action: 'entry', periodId, employeeId, version: 1, sourceReference: 'Imported terms',
    lines: [{ kind: 'earning', label: 'Base', amount: '1500' }] })
  assert.equal((await list()).find(row => row.id === secondId)?.undoBlocked, 'usedInRun')
  assert.equal((await post('undo', { id: secondId, key: randomUUID() })).statusCode, 409)
  const undone = await post('undo', { id: key, key: randomUUID() })
  assert.equal(undone.statusCode, 200, undone.body)
  const undoneReceipt = (await list()).find(row => row.id === key)
  assert.equal(undoneReceipt?.undone, true)
  assert.equal(undoneReceipt.canUndo, false)
  assert.equal(await f.db.payrollEmployee.count({ where: { bookId: f.book.id, employeeNumber: 'EMP-42' } }), 1)
})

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
  const outside = await f.seed({ action: 'employee', employerId: f.employerId, employeeNumber: '＝PRIVATE' })
  await f.seed({ action: 'terms', employeeId: outside, effectiveOn: dates.startOn, country: 'GB', currency: 'GBP',
    basePay: '2000', frequency: 'monthly', jobTitle: 'Installer' })
  assert.equal((await f.post({ action: 'approve', periodId, version: 2 })).statusCode, 409)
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
  const { periodId, entry } = await f.draft(null, f.seed)
  const path = base + '/periods/' + periodId
  const seeded = await f.seed(entry)
  const anotherEmployee = await f.seed({ action: 'employee', employerId: f.employerId, employeeNumber: 'EMP-43' })
  await f.seed({ action: 'terms', employeeId: anotherEmployee, effectiveOn: dates.startOn, country: 'GB', currency: 'GBP',
    frequency: 'monthly', basePay: '2800', jobTitle: 'Welder' })
  const unpaid = await f.seed({ ...entry, employeeId: anotherEmployee, version: 2 })
  const mark = { action: 'markPaid' as const, periodId, version: 5, paymentVersion: 0, entryIds: [seeded],
    paidOn: '2026-12-01', paidFrom: 'Payroll account' }
  const key = randomUUID()
  assert.equal((await f.post({ ...mark, version: 3 }, key)).statusCode, 409)
  await f.seed({ action: 'approve', version: 3, periodId })
  await f.seed({ action: 'finalize', version: 4, periodId })
  assert.equal((await f.post({ ...mark, version: 4 }, key)).statusCode, 409)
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
  const concurrent = await Promise.all([f.post(mark, key), f.post(mark, key)])
  assert.deepEqual(concurrent.map(response => response.statusCode), [200, 200])
  const read = async () => (await f.app.inject(path)).json().data
  const partial = await read()
  assert.deepEqual(partial.payments.batches[0].entryIds, [seeded])
  assert.equal((await f.post({ ...mark, paymentVersion: 1 })).statusCode, 409)
  assert.equal((await f.post({ ...mark, entryIds: [unpaid] })).statusCode, 409)
  const undo = { action: 'undoPayment' as const, periodId, version: 5, paymentVersion: 1,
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

requireDb('unbound historical runs finish and correct without changing the sealed payslip', async t => {
  const f = await setup(t)
  const legacy = await f.db.payrollEmployee.create({ data: { bookId: f.book.id, employeeNumber: 'OLD-1' } })
  const legacyRun = await f.db.payrollPeriod.create({ data: { bookId: f.book.id, startOn: new Date(dates.startOn),
    endOn: new Date(dates.endOn), payOn: new Date(dates.payOn), currency: 'GBP' } })
  await f.write({ action: 'terms', employeeId: legacy.id, effectiveOn: dates.startOn, country: 'GB', currency: 'GBP',
    basePay: '1200', frequency: 'monthly', jobTitle: 'Assembler' })
  const { entry } = await f.draft(null, f.seed)
  assert.equal((await f.post({ ...entry, employeeId: legacy.id })).statusCode, 404)
  const id = await f.write({ ...entry, periodId: legacyRun.id, employeeId: legacy.id, version: 2 })
  f.session.actor = await f.addActor(['runView', 'runApprove'])
  await f.write({ action: 'approve', periodId: legacyRun.id, version: 3 })
  f.session.actor = f.manager
  await f.write({ action: 'finalize', periodId: legacyRun.id, version: 4 })
  const slip = await f.app.inject(base + '/payslips/' + id)
  assert.equal(slip.statusCode, 200, slip.body)
  assert.equal(Object.hasOwn(slip.json().data.period, 'employerId'), false)
  assert.equal(Object.hasOwn(slip.json().data.period, 'taxPayOn'), false)
  const correction = await f.write({ action: 'correct', periodId: legacyRun.id, version: 5, reason: 'Overtime' })
  await f.write({ ...entry, periodId: correction, employeeId: legacy.id })
  assert.equal((await f.app.inject(base + '/payslips/' + id)).body, slip.body)
})

requireDb('retry keys and competing edits produce one receipt and one version', async t => {
  const f = await setup(t), { entry, periodId } = await f.draft()
  const key = randomUUID()
  const [a, b] = await Promise.all([f.write(entry, key), f.write(entry, key)])
  assert.equal(a, b)
  assert.equal((await f.post({ ...entry, sourceReference: 'different' }, key)).statusCode, 409)
  const attempts = await Promise.all(['first', 'second'].map(label => f.post({ ...entry, version: 2,
    sourceReference: label })))
  assert.deepEqual(attempts.map(r => r.statusCode).sort(), [200, 409])
  const detail = (await f.app.inject(base + '/periods/' + periodId)).json().data
  assert.equal(detail.version, 3)
  assert.equal(detail.entries.length, 1)
  assert.equal((await f.post({ action: 'period', employerId: f.employerId, ...dates })).statusCode, 409)
  const overlap = await f.write({ action: 'period', employerId: f.employerId, ...dates, startOn: '2027-01-15' })
  assert.equal((await f.post({ ...entry, periodId: overlap })).statusCode, 409)
})

requireDb('another approver signs the frozen run and compensating correction. Export is audited', async t => {
  const f = await setup(t), { periodId, entry } = await f.draft()
  const approver = await f.addActor(['runView', 'runApprove']), id = await f.write(entry)
  const url = base + '/payslips/' + id
  assert.equal((await f.app.inject(url)).statusCode, 404)
  assert.equal((await f.post({ action: 'approve', periodId, version: 2 })).json().error.code,
    'FINANCE_PAYROLL_SECOND_APPROVER')
  f.session.actor = approver
  const detail = (await f.app.inject(base + '/periods/' + periodId)).json().data
  assert.equal(detail.entries[0].employeeNumber, 'EMP-42')
  assert.equal(detail.canApprove, true)
  await f.write({ action: 'approve', periodId, version: 2 })
  f.session.actor = f.manager
  assert.equal((await f.post({ ...entry, version: 3 })).statusCode, 409)
  await f.write({ action: 'finalize', periodId, version: 3 })
  const slip = await f.app.inject(url)
  assert.equal(slip.statusCode, 200, slip.body)
  assert.equal(slip.json().data.entry.net, '9007199254740993.05')
  const text = await f.app.inject(url + '/download')
  assert.equal(text.statusCode, 200, text.body)
  assert.equal(slip.json().data.view.net, '9007199254740993.05')
  assert.ok(!Object.hasOwn(slip.json().data.view, 'entryId'))
  assert.match(text.body, /Pay received  9007199254740993.05 GBP/)
  assert.ok(!text.body.includes(id) && !text.body.includes(sourceReference))
  assert.equal(text.headers['content-disposition'], 'attachment; filename="payslip-2027-01-01-to-2027-01-31.txt"')
  assert.equal(await f.db.payrollMutation.count({ where: { resultId: id, action: 'download',
    actorId: f.manager.actor.actorId } }), 1)
  const adjustment = await f.write({ action: 'correct', periodId, version: 4, reason: 'Reverse extra allowance' })
  await f.write({ ...entry, periodId: adjustment, lines: [{ ...lines[0], amount: '-0.05' }] })
  f.session.actor = approver
  await f.write({ action: 'approve', periodId: adjustment, version: 2 })
  f.session.actor = f.manager
  await f.write({ action: 'finalize', periodId: adjustment, version: 3 })
  assert.equal((await f.app.inject(url)).body, slip.body)
  assert.equal((await f.app.inject(base + '/periods/' + adjustment)).json().data.entries[0].net, '-0.05')
})

requireDb('payroll excludes sibling teams, other tenants, broad owner grants and read-only draft discovery', async t =>
  {
  const f = await setup(t), { periodId, entry } = await f.draft()
  const sibling = await f.addActor(['runView','runEdit','peopleView'], (await f.addTeam()).id)
  f.session.actor = sibling
  assert.equal((await f.app.inject(base + '/periods/' + periodId)).statusCode, 404)
  assert.equal((await f.post(entry)).statusCode, 404)
  assert.deepEqual((await f.app.inject(base)).json().data.employees, [])
  const other = await setup(t)
  assert.equal((await other.app.inject(base + '/periods/' + periodId)).statusCode, 404)
  f.session.actor = await f.addActor(['runView'])
  assert.deepEqual((await f.app.inject(base)).json().data.periods, [])
  assert.equal((await f.app.inject(base + '/periods/' + periodId)).statusCode, 404)
  assert.equal((await f.post(entry)).statusCode, 403)
  const ungranted = await f.addActor([])
  f.session.actor = ungranted
  await createPolicyRule(f.db, { ...payrollRules.runView, scope: 'organization', scopeId: f.org.id,
    organizationId: f.org.id,
    effect: 'allow', createdBy: f.manager.actor.actorId, bindings: [{ actorType: 'user',
      actorId: ungranted.actor.actorId }] })
  await createPolicyRule(f.db, { ...payrollRules.runView, scope: 'team', scopeId: f.team.id,
    organizationId: f.org.id, effect: 'allow', conditions: { departmentId: randomUUID() },
    createdBy: f.manager.actor.actorId, bindings: [{ actorType: 'user', actorId: ungranted.actor.actorId }] })
  assert.equal((await f.app.inject(base + '/access')).json().data.runsVisible, false)
  assert.equal((await f.app.inject(base)).statusCode, 403)
})

requireDb('only the trusted calculator can pin evidence. A replay does not recalculate', async t => {
  const f = await setup(t), { periodId, employeeId, entry, termId } = await f.draft()
  const request = { key: randomUUID(), periodId, employeeId, version: 1, intent: { factsVersion: 1 } }
  let calls = 0
  const write = () => saveCalculatedPayrollEntry(f.db, f.manager, request, async (_tx, period, term) => {
    calls++
    assert.equal(period.id, periodId)
    assert.equal(term.id, termId)
    return { lines: [...lines], sourceReference: 'Verified provider result', rulesVersion: 'test-pinned-v1',
      evidence: { appliedVersion: 1 } }
  })
  assert.deepEqual(await write(), await write())
  assert.equal(calls, 1)
  const detail = (await f.app.inject(base + '/periods/' + periodId)).json().data
  assert.equal(detail.entries[0].source.rulesVersion, 'test-pinned-v1')
  assert.equal(PayrollRequestSchema.safeParse({ key: randomUUID(), command: { ...entry,
    source: detail.entries[0].source } }).success, false)
})

requireDb('revoking the binding denies a retry and unrepresentable payroll conditions grant nothing', async t => {
  const f = await setup(t)
  const key = randomUUID(), command = { action: 'employee', employerId: f.employerId, employeeNumber: 'PAY-1', payslipName: 'Taylor May' } as const
  await f.write(command, key)
  const binding = await f.db.policyBinding.findFirstOrThrow({ where: { actorId: f.manager.actor.actorId,
    policyRule: { resourceType: 'finance_payroll_people', action: 'create', scopeId: f.team.id } } })
  await f.db.policyBinding.delete({ where: { id: binding.id } })
  assert.equal((await f.post(command, key)).statusCode, 403)
  const receipt = await f.db.payrollMutation.findFirstOrThrow({ where: { key, book: {
    teamId: f.team.id, organizationId: f.org.id } } })
  await assert.rejects(f.db.payrollMutation.update({ where: { bookId_key: { bookId: receipt.bookId, key } },
    data: { actorId: randomUUID() } }))
})

requireDb('dated facts fence a computed draft, retain their source and expire payment details', async t => {
  const f = await setup(t), { employeeId, periodId } = await f.draft()
  const url = base + '/people/' + employeeId + '/country-facts'
  const calculate = base + '/runs/' + periodId + '/people/' + employeeId + '/calculation/'
  const post = (url:string, payload:Record<string, unknown>) => f.app.inject({ method:'POST', url, payload,
    headers:{ origin:'https://test.nessie.test' } })
  const read = (day:string) => f.app.inject(url + '?asOf=' + day)
  const asOf = dates.taxPayOn
  const before = (await read(asOf)).json().data
  assert.equal(before.country, 'GB')
  assert.equal(before.fields.find((field: {key:string}) => field.key === 'employment').kind, 'confirmation')
  const facts = { basePayConfirmed:true,taxJurisdiction:'England',taxCode:'1257L',taxBasis:'week1Month1',
    nicCategory:'A',employment:'nonDirector',payComposition:'ordinaryCashOnly',deductions:'payeAndClass1Only',
    'yearToDateBeforePayment.taxYearStart':'2026-04-06','yearToDateBeforePayment.taxablePay':'0',
    'yearToDateBeforePayment.taxPaid':'0' }
  const write = { country:'GB',policyVersion:before.policyVersion,effectiveFrom:asOf,expectedRevision:before.revision,
    source:'Payroll notice',values:facts }
  const absent = (await post(calculate + 'preview',{ expectedVersion:1 })).json().data
  assert.equal(absent.reason,'missing_details')
  assert.equal(Object.hasOwn(absent,'gross'),false)
  assert.equal((await post(url,{ ...write,values:{ employment:'director' } })).statusCode,400)
  const saved = await post(url,write)
  assert.equal(saved.statusCode,200,saved.body)
  const preview = async () => (await post(calculate + 'preview',{ expectedVersion:1 })).json().data
  const stale = await preview()
  assert.equal(stale.status,'calculated')
  assert.equal(stale.gross,'5123.12')
  const changed = { ...write,values:{ taxCode:'BR' },source:'Revised payroll notice',expectedRevision:saved.json().data.revision }
  assert.equal((await post(url,changed)).statusCode,200)
  assert.equal((await post(url,write)).statusCode,409)
  const apply = (previewToken:string,key = randomUUID()) => post(calculate + 'apply',{ expectedVersion:1,previewToken,key })
  assert.equal((await apply(stale.previewToken)).statusCode,409)
  const current = await preview(), key = randomUUID()
  const receipt = await apply(current.previewToken,key)
  assert.equal(receipt.statusCode,200,receipt.body)
  assert.deepEqual((await apply(current.previewToken,key)).json().data,receipt.json().data)
  const entry = (await f.app.inject(base + '/periods/' + periodId)).json().data.entries[0]
  assert.equal(entry.source.kind,'calculated')
  assert.equal(entry.source.rulesVersion,before.policyVersion)
  assert.equal(entry.net,current.net)
  const future = (await read('2027-02-07')).json().data
  assert.equal(future.values.taxCode,'BR')
  assert.equal(future.evidence.taxCode.source,'Revised payroll notice')
  assert.equal(Object.hasOwn(future.values,'basePayConfirmed'),false)
  const sibling = await f.addTeam()
  f.session.actor = await f.addActor(['peopleView','runView','runEdit'],sibling.id)
  assert.equal((await read(asOf)).statusCode,404)
  assert.equal((await apply(current.previewToken,key)).statusCode,404)
})

requireDb('daily hours use dated rates and provider leave pay, stay private and lock on approval', async t => {
  const f = await setup(t)
  const { periodId, employeeId, termId } = await f.draft()
  const second = await f.addActor(['runView', 'runApprove'])
  const accountant = await f.addActor(['runView', 'runExport', 'peopleView'])
  const post = (data: object, key = randomUUID()) => f.app.inject({ method: 'POST', url: base + '/time',
    payload: { key, command: { periodId, employeeId, ...data } }, headers: { origin: 'https://test.nessie.test' } })
  const save = async (data: object, key = randomUUID()) => {
    const res = await post(data, key)
    assert.equal(res.statusCode, 200, res.body)
    return res.json().data.id
  }
  await save({ action: 'rates', version: 1, termId, rates: { normal: '17.125', extra: [{ kind: 'Night', rate: '24' }] } })
  const leave = { days: '0.5', effect: 'paid', source: 'Provider 52', amount: '42.13',
    reason: 'Private medical reason', entitlementDays: '8.5' }
  const day = { action: 'day', version: 2, date: '2027-01-07', hours: { normalHours: '2.5',
    extraHours: [{ kind: 'Night', hours: '1.5' }] }, leave }
  const key = randomUUID()
  assert.equal(await save(day, key), await save(day, key))
  assert.equal((await post({ ...day, date: '2027-01-08' })).statusCode, 409)
  assert.equal((await post({ ...day, version: 3, date: '2027-02-01' })).statusCode, 400)
  await save({ action: 'prepare', version: 3 })
  const detail = (await f.app.inject(base + '/periods/' + periodId)).json().data
  assert.equal(detail.entries[0].gross, '120.94')
  assert.deepEqual(detail.entries[0].lines.map((l: { time: { unit: string }; amount: string }) =>
    [l.time.unit, l.amount]), [['hour', '42.81'], ['hour', '36.00'], ['day', '42.13']])
  assert.equal(detail.entries[0].lines[0].time.termId, termId)
  assert.equal(detail.entries[0].lines[0].time.date, day.date)
  assert.doesNotMatch(JSON.stringify(detail), /Private medical reason|entitlementDays/)
  const selfApproval = await f.post({ action: 'approve', periodId, version: 4 })
  assert.equal(selfApproval.statusCode, 403, selfApproval.body)
  assert.equal(selfApproval.json().error.code, 'FINANCE_PAYROLL_SECOND_APPROVER')
  await save({ ...day, version: 4, hours: { normalHours: '2', extraHours: [] } })
  f.session.actor = second
  assert.equal((await f.post({ action: 'approve', periodId, version: 5 })).statusCode, 409)
  f.session.actor = f.manager
  await save({ action: 'prepare', version: 5 })
  f.session.actor = second
  await f.write({ action: 'approve', periodId, version: 6 })
  f.session.actor = f.manager
  assert.equal((await post({ ...day, version: 7 })).statusCode, 409)
  await f.write({ action: 'finalize', periodId, version: 7 })
  assert.match((await f.app.inject(base + '/time?period=' + periodId)).body, /Private medical reason/)
  f.session.actor = accountant
  const redacted = await f.app.inject(base + '/time?period=' + periodId)
  assert.equal(redacted.statusCode, 200)
  assert.doesNotMatch(redacted.body, /Private medical reason|8\.5/)
})

requireDb('changing a payroll member never transfers a sealed payslip to the replacement', async t => {
  const f = await setup(t, [])
  const { employeeId, entry, periodId } = await f.draft(null, f.seed)
  const subject = randomUUID(), replacement = randomUUID()
  const binding = { organizationId: f.org.id, teamId: f.team.id, uoaSubject: subject }
  const link = (expectedSubject: string | null, uoaSubject: string | null) =>
    f.seed({ action: 'member', employeeId, expectedSubject, uoaSubject, ...(expectedSubject && { reason: 'Confirmed team membership change' }) })
  await link(null, subject)
  await assert.rejects(f.seed({ action: 'employee', employerId: f.employerId, payslipName: 'Other worker',
    employeeNumber: 'EMP-43', uoaSubject: subject }), /member_linked/)
  const entryId = await f.seed(entry)
  await f.seed({ action: 'approve', periodId, version: 2 })
  await f.seed({ action: 'finalize', periodId, version: 3 })
  assert.equal((await readOwnPayrollSlip(f.db, binding, entryId)).employeeNumber, 'EMP-42')
  assert.equal((await f.db.payrollSlipName.findUniqueOrThrow({ where: { entryId } })).workerName, 'Rowan Reed')
  await f.seed({ action: 'payslipName', employeeId, expectedName: 'Rowan Reed', payslipName: 'Rowan Green', reason: 'Updated payroll declaration' })
  assert.equal((await f.db.payrollSlipName.findUniqueOrThrow({ where: { entryId } })).workerName, 'Rowan Reed')
  await assert.rejects(f.seed({ action: 'member', employeeId, expectedSubject: subject, uoaSubject: null }), /invalid/)
  await link(subject, null)
  assert.equal(await hasOwnPayrollSlips(f.db, binding), false)
  await link(null, replacement)
  await assert.rejects(link(null, subject), /conflict/)
  const next = { ...binding, uoaSubject: replacement }
  assert.deepEqual(await listOwnPayrollSlips(f.db, next), [])
  await assert.rejects(readOwnPayrollSlip(f.db, next, entryId), /not_found/)
  const correction = await f.seed({ action: 'correct', periodId, version: 4, reason: 'Correct the original' })
  await f.seed({ ...entry, periodId: correction, sourceReference: 'Correction' })
  await f.seed({ action: 'approve', periodId: correction, version: 2 })
  await f.seed({ action: 'finalize', periodId: correction, version: 3 })
  assert.equal(await hasOwnPayrollSlips(f.db, next), false)
  await link(replacement, subject)
  assert.equal(await hasOwnPayrollSlips(f.db, binding), true)
})

requireDb('ordinary approval requires every eligible employee or an independently reviewed exclusion', async t => {
  const f = await setup(t)
  const term = { action: 'terms', effectiveOn: dates.startOn, currency: 'GBP', country: 'GB',
    jobTitle: 'Clerk', frequency: 'monthly', basePay: '100' } as const
  const hire = async (employeeNumber: string, employerId = f.employerId) =>
    f.seed({ action: 'employee', employerId, employeeNumber })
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
  const exclude = { action: 'participation', periodId, version: 2, employeeId: absent, termId,
    excluded: true, reason: 'Paid on the separate weekly schedule' } as const
  const concurrent = await Promise.all([f.post(exclude), f.post(exclude)])
  assert.deepEqual(concurrent.map(r => r.statusCode).sort(), [200,409])
  assert.equal((await approve(3)).json().error.code, 'FINANCE_PAYROLL_SECOND_APPROVER')
  assert.equal((await f.post({ ...entry, employeeId: absent, version: 3 })).statusCode, 409)
  await f.write({ ...exclude, excluded: false, version: 3, reason: 'Schedule corrected' })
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
