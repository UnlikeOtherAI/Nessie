import assert from 'node:assert/strict'
import AdmZip from 'adm-zip'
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
  const month = await f.app.inject(base + '/months/2027-01/working-papers')
  assert.deepEqual(JSON.parse(new AdmZip(month.rawPayload).readAsText('payroll/manifest.json')).runIds, [periodId])
  await f.db.payrollApproverLimit.create({ data: { bookId: f.book.id,
    actorId: f.session.actor.actor.actorId, departmentIds: [] } })
  assert.equal((await f.app.inject(route)).statusCode, 404)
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
    action, organizationId: f.org.id, scope: 'team', scopeId: f.team.id, effect: 'allow', createdBy: f.manager.actor.actorId,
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
