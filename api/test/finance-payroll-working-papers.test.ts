import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { FastifyRequest } from 'fastify'
import AdmZip from 'adm-zip'
import { prepareEmployeeAccess } from '../src/services/finance-employee/access.js'
import { payslipDigest } from '../src/services/finance-employee/presence.js'
import { stagePayrollPapers } from '../src/services/finance-accountant-package/payroll.js'
import { randomUUID } from 'node:crypto'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { payrollRules } from '../src/services/finance-payroll/access.js'
import { base, lines, requireDb, setup } from './finance-payroll.fixture.js'

requireDb('finalized working papers enforce payroll export, team, run state and departmental scope', async t => {
  const f = await setup(t, { workingPapers: true })
  const { periodId, entry } = await f.draft(null, f.seed)
  const route = base + '/periods/' + periodId + '/working-papers'
  assert.equal((await f.app.inject(route)).statusCode, 404)
  await f.seed(entry)
  await f.seed({ action: 'approve', version: 2, periodId })
  await f.seed({ action: 'finalize', version: 3, periodId })
  f.session.actor = await f.addActor(['runView'])
  assert.equal((await f.app.inject(route)).statusCode, 403)
  f.session.actor = await f.addActor(['runView', 'runExport'], (await f.addTeam()).id)
  assert.equal((await f.app.inject(route)).statusCode, 404)
  f.session.actor = f.manager
  const download = await f.app.inject(route)
  assert.equal(download.statusCode, 200, download.statusCode !== 200 ? download.body : '')
  const zip = new AdmZip(download.rawPayload)
  const manifest = JSON.parse(zip.readAsText('payroll/manifest.json'))
  assert.deepEqual(manifest.runIds, [periodId])
  assert.deepEqual(manifest.scope, { organizationId: f.org.id, teamId: f.team.id })
  const path = 'payroll/' + periodId + '/'
  const paymentList = JSON.parse(zip.readAsText(path + 'payment-list.json'))
  assert.equal(paymentList.payments[0].net, '9007199254740993.05')
  assert.equal(JSON.parse(zip.readAsText(path + 'totals-by-kind.json')).totals[0].amount, lines[0].amount)
  const renderedSlip = zip.readAsText(path + 'payslips/' + paymentList.payments[0].entryId + '.txt')
  assert.match(renderedSlip, /Pay number  EMP-42/)
  assert.match(renderedSlip, /Name on payslip  Rowan Reed/)
  assert.ok(zip.getEntries().every(file => file.entryName.startsWith('payroll/')))
  const csv = await f.app.inject(base + '/periods/' + periodId + '/working-paper.csv')
  assert.equal(csv.statusCode, 200, csv.body)
  assert.equal(csv.body, zip.readAsText(path + 'working-paper.csv'))
  assert.match(csv.body, /"GB".*"EMP-42".*"earning","Base pay","9007199254740993.15","GBP"/)
  assert.equal(await f.db.payrollMutation.count({ where: { bookId: f.book.id, resultId: periodId,
    action: 'working_papers_download' } }), 2)
  const month = await f.app.inject(base + '/months/2027-01/working-papers')
  assert.deepEqual(JSON.parse(new AdmZip(month.rawPayload).readAsText('payroll/manifest.json')).runIds, [periodId])
  await f.db.payrollApproverLimit.create({ data: { bookId: f.book.id,
    actorId: f.session.actor.actor.actorId, departmentIds: [] } })
  assert.equal((await f.app.inject(route)).statusCode, 403)
})

requireDb('a combined month-end ZIP requires both authorizations and cash-only archives disclose no pay', async t => {
  const f = await setup(t, { workingPapers: true })
  const { periodId, entry } = await f.draft(null, f.seed)
  await f.seed(entry)
  await f.seed({ action: 'approve', version: 2, periodId })
  await f.seed({ action: 'finalize', version: 3, periodId })
  const route = '/api/finance/cash/reports/accountant-packages/internal/2027-01'
  f.session.actor = f.manager
  assert.equal((await f.app.inject(route + '?payroll=include')).statusCode, 403)
  const cashOnly = await f.addActor([])
  f.session.actor = cashOnly
  for (const action of ['view', 'create'] as const) await createPolicyRule(f.db, { resourceType: 'finance_cash',
    action, organizationId: f.org.id, scope: 'team', scopeId: f.team.id, effect: 'allow',
    createdBy: f.manager.actor.actorId,
    bindings: [{ actorType: 'user', actorId: cashOnly.actor.actorId }] })
  assert.equal((await f.app.inject(base + '/months/2027-01/working-papers')).statusCode, 403)
  assert.equal((await f.app.inject(route + '?payroll=include')).statusCode, 403)
  const cash = await f.app.inject(route)
  assert.equal(cash.statusCode, 200, cash.statusCode === 200 ? '' : cash.body)
  const zip = new AdmZip(cash.rawPayload)
  assert.deepEqual(JSON.parse(zip.readAsText('manifest.json')).payroll, { status: 'prepared_separately' })
  assert.ok(zip.getEntries().every(file => !file.entryName.startsWith('payroll/')))
  for (const rule of [payrollRules.runView, payrollRules.runExport]) await createPolicyRule(f.db, { ...rule,
    organizationId: f.org.id, scope: 'team', scopeId: f.team.id, effect: 'allow', createdBy: f.manager.actor.actorId,
    bindings: [{ actorType: 'user', actorId: cashOnly.actor.actorId }] })
  const combined = await f.app.inject(route + '?payroll=include')
  assert.equal(combined.statusCode, 200, combined.statusCode === 200 ? '' : combined.body)
  const archive = new AdmZip(combined.rawPayload)
  const manifest = JSON.parse(archive.readAsText('manifest.json'))
  assert.deepEqual(JSON.parse(archive.readAsText(manifest.payroll.manifest)).runIds, [periodId])
  assert.ok(archive.getEntry('receipts.json'))
})

requireDb('the itemized CSV uses sealed names, active paid dates, and one amount-free row per exclusion', async t => {
  const f = await setup(t, { workingPapers: true })
  const department = await f.db.payrollDepartment.create({ data: { bookId: f.book.id, employerId: f.employerId,
    name: 'Studio', costCode: 'D20' } })
  const otherId = await f.seed({ action: 'employee', employerId: f.employerId, employeeNumber: '＝EXCLUDED' })
  await f.seed({ action: 'terms', employeeId: otherId, departmentId: department.id, effectiveOn: '2026-01-01',
    jobTitle: 'Writer', country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: '1.00' })
  const other = await f.db.payrollTerm.findFirstOrThrow({ where: { bookId: f.book.id, employeeId: otherId } })
  const { periodId, entry, employeeId } = await f.draft(department.id, f.seed)
  await f.db.payrollEmployee.update({ where: { id: employeeId }, data: { payslipName: 'Sealed Name' } })
  await f.seed(entry)
  const audit = (action: string, command: object, key = randomUUID()) => f.db.payrollMutation.create({
    data: { bookId: f.book.id, resultId: periodId, key, action, inputHash: '0'.repeat(64),
      actorId: f.manager.actor.actorId, command: JSON.parse(JSON.stringify(command)) } })
  await audit('participation', { employeeId: otherId, employeeNumber: '＝EXCLUDED', termId: other.id,
    departmentId: department.id, version: 2, excluded: true, reason: 'No pay this period' })
  await f.seed({ action: 'approve', version: 2, periodId })
  await f.seed({ action: 'finalize', version: 3, periodId })
  await f.db.payrollEmployee.update({ where: { id: employeeId }, data: { payslipName: 'Later Name' } })
  const paid = await f.db.payrollEntry.findFirstOrThrow({ where: { periodId, employeeId } })
  const batchId = randomUUID()
  const mark = { action: 'markPaid', periodId, version: 4, paymentVersion: 0, paidOn: '2026-12-01',
    paidFrom: 'Bank-private', reference: 'private transfer ref', entryIds: [paid.id] }
  await audit('markPaid', mark, batchId)
  const url = base + '/periods/' + periodId + '/working-paper.csv'
  const csv = await f.app.inject(url)
  assert.equal(csv.statusCode, 200, csv.body)
  const rows = csv.body.trimEnd().split('\r\n')
  assert.equal(rows.length, 5)
  assert.ok(rows.slice(1, 4).every(row => row.includes('"Sealed Name","Studio","D20"') && row.includes('"2026-12-01"')))
  assert.match(rows[4]!, /"'＝EXCLUDED","","Studio","D20","excluded","","","GBP"/u)
  assert.match(rows[4]!, /"No pay this period"$/u)
  assert.doesNotMatch(csv.body, /Later Name|Bank-private|private transfer ref/u)
  await audit('undoPayment', { action: 'undoPayment', periodId, version: 4, paymentVersion: 1, batchId,
    reason: 'Correction' })
  assert.doesNotMatch((await f.app.inject(url)).body, /2026-12-01/)
  const history = await f.app.inject(base + '/periods/' + periodId)
  assert.equal(history.json().data.paperDownloads.length, 2)
})

async function paidExporter(t: TestContext) {
  const f = await setup(t, { signed: true, workingPapers: true })
  f.app.addHook('onRequest', async req => { req.authenticatedWith = 'session' })
  const actor = f.manager
  const subject = actor.actionContext.uoaIdentity!.subject
  // Create the other employment first so both rows are required for a complete run.
  const other = await f.seed({ action: 'employee', employerId: f.employerId, employeeNumber: 'EMP-OTHER' })
  await f.seed({ action: 'terms', employeeId: other, effectiveOn: '2026-01-01', jobTitle: 'Writer',
    country: 'GB', currency: 'GBP', frequency: 'monthly', basePay: '100.00' })
  const { periodId, entry, employeeId } = await f.draft(null, f.seed)
  await f.seed({ action: 'member', employeeId, expectedSubject: null, uoaSubject: subject })
  const entryId = await f.seed(entry)
  await f.seed({ ...entry, employeeId: other, version: 2 })
  await f.seed({ action: 'approve', version: 3, periodId })
  await f.seed({ action: 'finalize', version: 4, periodId })
  const access = await prepareEmployeeAccess({ authenticatedWith: 'session' } as FastifyRequest, actor)
  const sessionId = actor.actionContext.sessionId!
  const prove = async (hash = payslipDigest(access), expiresAt = new Date(Date.now() + 60_000)) => {
    const payload = { scopeHash: hash }
    await f.db.ephemeralAuthToken.upsert({
      where: { kind_lookupKey: { kind: 'finance_payslip_verification', lookupKey: sessionId } },
      create: { kind: 'finance_payslip_verification', lookupKey: sessionId, payload, expiresAt },
      update: { payload, expiresAt },
    })
  }
  return { ...f, subject, access, prove, periodId, entryId, employeeId,
    csv: base + '/periods/' + periodId + '/working-paper.csv' }
}

for (const format of ['csv', 'runZip', 'monthZip', 'combined'] as const) {
  requireDb('paid exporter confirms once and receives all rows in ' + format, async t => {
    const f = await paidExporter(t)
    const routes = { csv: f.csv, runZip: base + '/periods/' + f.periodId + '/working-papers',
      monthZip: base + '/months/2027-01/working-papers',
      combined: '/api/finance/cash/reports/accountant-packages/internal/2027-01?payroll=include' }
    if (format === 'combined') {
      for (const action of ['view', 'create'] as const) await createPolicyRule(f.db, { resourceType: 'finance_cash',
        action, organizationId: f.org.id, scope: 'team', scopeId: f.team.id, effect: 'allow',
        createdBy: f.manager.actor.actorId, bindings: [{ actorType: 'user', actorId: f.manager.actor.actorId }] })
    }
    const fetch = () => f.app.inject(routes[format])
    const refused = await fetch()
    assert.equal(refused.statusCode, 403)
    assert.equal(refused.json().error.code, 'FINANCE_PAYROLL_CONFIRMATION_REQUIRED')
    assert.ok(!refused.body.includes('EMP-42') && !refused.body.includes(f.subject))
    await f.prove()
    const result = await fetch()
    assert.equal(result.statusCode, 200)
    const csv = format === 'csv' ? result.body
      : new AdmZip(result.rawPayload).readAsText('payroll/' + f.periodId + '/working-paper.csv')
    assert.match(csv, /EMP-OTHER/)
    assert.match(csv, /EMP-42/)
    assert.ok(!csv.includes(f.subject))
    const receipts = (action: string) => f.db.payrollMutation.count({ where: { bookId: f.book.id, action } })
    assert.equal(await receipts('working_papers_download'), 1)
    assert.equal(await receipts('download'), format === 'csv' ? 0 : 2)
  })
}

requireDb('confirmed exporters keep the personal single-slip path and cannot open mismatched historical recipients', async t => {
  const f = await paidExporter(t)
  await f.prove()
  const single = base + '/payslips/' + f.entryId
  for (const url of [single, single + '/download'])
    assert.equal((await f.app.inject(url)).json().error.code, 'FINANCE_PAYROLL_OWN_PAYSLIP')
  const next = await f.addActor(['runView', 'runExport'])
  await f.seed({ action: 'member', employeeId: f.employeeId, expectedSubject: f.subject,
    uoaSubject: next.actionContext.uoaIdentity!.subject, reason: 'Correct payroll link' })
  for (const actor of [f.manager, next]) {
    f.session.actor = actor
    for (const url of [single, f.csv]) {
      const denied = await f.app.inject(url)
      assert.equal(denied.statusCode, 403)
      assert.equal(denied.json().error.code, 'FINANCE_PAYROLL_RECIPIENT_CHANGED')
      assert.ok(!denied.body.includes(f.subject))
    }
  }
})

requireDb('proof scope, expiry and rebinding are checked before the working papers and audit are released', async t => {
  const f = await paidExporter(t)
  await f.prove(payslipDigest({ ...f.access, scope: { ...f.access.scope, teamId: randomUUID() } }))
  assert.equal((await f.app.inject(f.csv)).json().error.code, 'FINANCE_PAYROLL_CONFIRMATION_REQUIRED')
  for (const change of ['expiry', 'department', 'binding']) {
    await f.prove()
    const stage = await stagePayrollPapers(f.db, f.manager, { runId: f.periodId }, async () => f.access, async () => {})
    if (change === 'expiry') await f.prove(undefined, new Date(0))
    else if (change === 'department') {
      const limit = { bookId: f.book.id, actorId: f.manager.actor.actorId }
      await f.db.payrollApproverLimit.create({ data: { ...limit, departmentIds: [] } })
      await assert.rejects(stage.recheck, /FINANCE_NATIVE_POLICY_DENIED/)
      await f.db.payrollApproverLimit.delete({ where: { bookId_actorId: limit } })
      continue
    } else await f.seed({ action: 'member', employeeId: f.employeeId, expectedSubject: f.subject,
      uoaSubject: null, reason: 'Employment link ended' })
    await assert.rejects(stage.recheck, change === 'expiry' ? /confirmation_required/ : /recipient_changed/)
  }
  assert.equal(await f.db.payrollMutation.count({ where: { bookId: f.book.id,
    action: { in: ['download', 'working_papers_download'] } } }), 0)
})
