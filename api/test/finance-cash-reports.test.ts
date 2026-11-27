import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cashDate } from '@nessie/schemas/finance-cash'
import { FinanceCashReportQuerySchema } from '@nessie/schemas/finance-cash-reports'
import { cashExportCsv, cashCsvText } from '../src/services/finance-cash-reports/csv.js'
import { cashExportDocument, freezeCashReport, readCashOverview, readCashReport,
  readFrozenCashReport } from '../src/services/finance-cash-reports/service.js'
import { registerFinanceCashReportRoutes } from '../src/routes/finance-cash-reports.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule, deletePolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { fenceTransactionBoundary } from './finance-native-commit-fence.fixture.js'

test('report selection rejects backwards periods and protects spreadsheet labels', () => {
  assert.equal(FinanceCashReportQuerySchema.safeParse({ since: '2024-01-01', until: '2023-12-31' }).success, false)
  assert.equal(FinanceCashReportQuerySchema.parse({ since: '2024-01-01', until: '2024-01-31', page: '2' }).page, 2)
  for (const label of ['=1+1', '  +1', '\t@SUM(2)', '\rformula', '-2024 cash', '\ufeff=1']) {
    assert.equal(cashCsvText(label), "'" + label)
  }
  assert.equal(cashCsvText('Plain "quoted" pen'), 'Plain "quoted" pen')
})

test('complete cash reports, exact currency exclusions, frozen bytes and private history', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Cash period reporting' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const otherTeam = await db.team.create({ data: { projectId: project.id } })
  const scope = { organizationId: org.id, teamId: team.id }
  const otherScope = { organizationId: org.id, teamId: otherTeam.id }
  const period = { since: '2024-02-01', until: '2024-02-29', currency: 'GBP' as const }
  const book = await db.financeCashBook.create({ data: scope })
  const otherBook = await db.financeCashBook.create({ data: otherScope })
  try {
    await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    await db.teamMember.createMany({ data: [team, otherTeam].map(item => ({ teamId: item.id, userId: user.id })) })
    for (const teamId of [team.id, otherTeam.id]) for (const action of ['view', 'create'] as const)
      await createPolicyRule(db, { organizationId: org.id, scope: 'team', scopeId: teamId, action,
        resourceType: 'finance_cash', effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }] })
    const actorFor = (teamId: string) => admitLocalFinanceHuman(db, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id }, tenant: { organizationId: org.id, teamId },
      actionContext: { requestId: randomUUID() },
    }))
    const actor = await actorFor(team.id)
    const otherActor = await actorFor(otherTeam.id)
    let requestActor = actor
    const app = Fastify()
    t.after(() => app.close())
    const deps = { prisma: db, requireActorContext: () => requestActor, requireUserActor: () => true,
      allowedCorsOrigins: new Set(['https://nessie.test']), config: { mode: 'local' },
      parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
      isJsonContentType: () => true } as unknown as RouteDeps
    registerFinanceCashReportRoutes(app, deps)
    const basePath = '/api/finance/cash/reports'
    const openedOn = cashDate('2024-01-01')
    const base = { bookId: book.id, currency: 'GBP', openedOn }
    const till = await db.financeCashAccount.create({ data: { ...base, name: '=Till', opening: '10.00' } })
    const reserve = await db.financeCashAccount.create({ data: { ...base, name: 'Archived', opening: '0',
      archivedAt: cashDate('2024-02-10') } })
    const euro = await db.financeCashAccount.create({ data: { ...base, name: 'Euro', opening: '1',
      currency: 'EUR' } })
    await db.financeCashAccount.createMany({ data: [
      ...Array.from({ length: 26 }, (_, index) => ({ ...base, name: 'Account ' + index, opening: '1' })),
      { ...base, openedOn: cashDate('2024-03-01'), name: 'Future', opening: '10000' },
      { ...base, bookId: otherBook.id, name: 'Other team', opening: '20000' },
    ] })
    const entry = (accountId: string, date: string, amount: string,
      values: { reversesId?: string; transferKey?: string; description?: string } = {}) =>
      db.financeCashEntry.create({ data: { bookId: book.id, accountId, bookedOn: cashDate(date),
        description: 'Cash source', amount, ...values } })
    const prior = await entry(till.id, '2024-01-20', '5')
    const compensation = await entry(till.id, '2024-02-02', '-5', { reversesId: prior.id })
    const key = randomUUID()
    await entry(till.id, '2024-02-04', '-2', { transferKey: key })
    await entry(reserve.id, '2024-02-04', '2', { transferKey: key })
    await db.financeCashEntry.createMany({ data: Array.from({ length: 250 }, () => {
      const transferKey = randomUUID()
      const shared = { bookId: book.id, bookedOn: cashDate('2024-02-04'), description: 'Paged transfer', transferKey }
      return [{ ...shared, accountId: till.id, amount: '-1' }, { ...shared, accountId: reserve.id, amount: '1' }]
    }).flat() })
    await entry(till.id, '2024-02-05', '-2', { description: '  ="p,q"\nline' })
    await entry(euro.id, '2024-02-07', '3')
    await entry(euro.id, '2024-02-08', '13')
    await db.financeExchangeRate.create({ data: { bookId: book.id, fromCurrency: 'EUR', toCurrency: 'GBP',
      effectiveOn: cashDate('2024-02-07'), rate: '0.5', source: 'Bank invoice', revision: 1 } })
    const original = Buffer.from('statement')
    const importFile = await db.financeCashStatement.create({ data: {
      bookId: book.id, accountId: till.id, endOn: cashDate('2024-02-28'), closingAmount: '6', original,
      filename: 'test.csv', contentHash: createHash('sha256').update(original).digest('hex'), importedBy: user.id,
    } })
    const overview = await readCashOverview(db, scope, cashDate('2024-02-29'))
    assert.deepEqual(overview.balances, [{ currency: 'EUR', amount: '17.00' }, { currency: 'GBP', amount: '34.00' }])
    const report = await readCashReport(db, actor, scope, period, { page: 1, flow: 'receipts', sourceCurrency: 'GBP' })
    assert.equal(report.total, 1)
    assert.equal(report.sources[0]?.id, compensation.id)
    assert.deepEqual(report.totals, [{ currency: 'EUR', incoming: '16.00', outgoing: '0.00', net: '16.00' },
      { currency: 'GBP', incoming: '-5.00', outgoing: '2.00', net: '-7.00' }])
    assert.deepEqual(report.reporting, { currency: 'GBP', incoming: '-3.50', outgoing: '2.00', net: '-5.50' })
    assert.equal(report.excludedMissingRate, 1)
    const transfers = await readCashReport(db, actor, scope, period, { page: 21, flow: 'transfers' })
    assert.equal(transfers.total, 502)
    assert.equal(transfers.sources.length, 2)
    assert.deepEqual(transfers.reporting, report.reporting)
    const freezeKey = randomUUID()
    const [first, replay] = await Promise.all([freezeCashReport(db, actor, freezeKey, period),
      freezeCashReport(db, actor, freezeKey, period)])
    assert.deepEqual(first, replay)
    await assert.rejects(freezeCashReport(db, actor, freezeKey, { ...period, until: '2024-02-15' }), { code: 'conflict' })
    await assert.rejects(readFrozenCashReport(db, otherScope, otherActor, first.resultId), { code: 'not_found' })
    await assert.rejects(readFrozenCashReport(db, scope, { ...actor,
      actor: { ...actor.actor, actorId: randomUUID() } }, first.resultId), { code: 'not_found' })
    const frozen = await readFrozenCashReport(db, scope, actor, first.resultId)
    assert.equal(frozen.accounts.length, 29)
    assert.equal(frozen.sources.length, 506)
    const document = cashExportDocument(frozen)
    assert.equal(document.statements[0]?.originalSource, '/api/finance/cash/statements/' + importFile.id + '/original')
    assert.equal(document.sources.find(item => item.id === compensation.id)?.originalSource, '/finance/live/cash/transactions/' + prior.id)
    const before = cashExportCsv(frozen)
    assert.ok(before.includes('"' + "'  =" + '""p,q""\nline"'))
    assert.ok(before.includes('"-5.00"'))
    await entry(till.id, '2024-02-27', '100')
    assert.equal(cashExportCsv(await readFrozenCashReport(db, scope, actor, first.resultId)), before)
    assert.equal((await readCashReport(db, actor, scope, period, { page: 1 })).exports[0]?.id, first.resultId)

    const download = (id: string, format: 'json' | 'csv') => app.inject(basePath + '/exports/' + id + '/' + format)
    const csv = await download(first.resultId, 'csv')
    assert.equal(csv.statusCode, 200, csv.body.slice(0, 200))
    assert.equal(csv.headers['cache-control'], 'private, no-store')
    assert.equal(csv.body, before)
    assert.deepEqual((await download(first.resultId, 'json')).json(), document)
    const nativeLedgerId = randomUUID()
    const grantReceivableReads = (teamId: string) =>
      Promise.all((['finance_invoice', 'finance_credit', 'finance_settlement'] as const).map(resourceType =>
        createPolicyRule(db, { organizationId: org.id, scope: 'team', scopeId: teamId,
          action: 'view', resourceType, effect: 'allow', createdBy: user.id,
          bindings: [{ actorType: 'user', actorId: user.id }] })))
    const permissions = await grantReceivableReads(team.id)
    const saveExport = (exportKey: string) => app.inject({ method: 'POST', url: basePath + '/exports',
      headers: { origin: 'https://nessie.test', 'content-type': 'application/json' },
      payload: { key: exportKey, command: period } })
    const noLedgerKey = randomUUID()
    const noLedger = await saveExport(noLedgerKey)
    assert.equal(noLedger.statusCode, 200, noLedger.body)
    const noLedgerId = noLedger.json().data.resultId
    const noLedgerDownload = await download(noLedgerId, 'json')
    assert.equal(noLedgerDownload.statusCode, 200, noLedgerDownload.body.slice(0, 200))
    assert.deepEqual(noLedgerDownload.json().excludedSections[0], { section: 'receivables', reason: 'no_native_ledger' })

    await db.financeNativeLedger.create({ data: { id: nativeLedgerId, ...scope } })
    const richerKey = randomUUID()
    const richer = await saveExport(richerKey)
    assert.equal(richer.statusCode, 200, richer.body)
    const richerId = richer.json().data.resultId
    assert.equal((await saveExport(richerKey)).json().data.resultId, richerId)
    const readable = await download(richerId, 'json')
    assert.equal(readable.statusCode, 200, readable.body.slice(0, 200))
    assert.equal(readable.json().receivables.ledgerId, nativeLedgerId)
    let revoked = false
    const revokingDb = fenceTransactionBoundary(db, { afterCommit: async () => {
      if (revoked) return
      await deletePolicyRule(db, permissions[0]!.id, org.id)
      revoked = true
    } })
    const heldHistory = await readCashReport(revokingDb, actor, scope, period, { page: 1 })
    assert.equal(revoked, true)
    assert.deepEqual(heldHistory.exports.map(item => item.id), [first.resultId])
    const denied = await download(richerId, 'json')
    assert.equal(denied.statusCode, 404, denied.body)
    assert.doesNotMatch(denied.body, new RegExp(nativeLedgerId))
    assert.equal((await download(noLedgerId, 'json')).statusCode, 404)
    for (const key of [richerKey, noLedgerKey]) {
      const retry = await saveExport(key)
      assert.equal(retry.statusCode, 404, retry.body)
      assert.doesNotMatch(retry.body, new RegExp(richerId + '|' + noLedgerId))
    }
    const current = await readCashReport(db, actor, scope, period, { page: 1 })
    assert.deepEqual(current.exports.map(item => item.id), [first.resultId])
    assert.equal((await saveExport(freezeKey)).json().data.resultId, first.resultId)
    assert.equal((await download(first.resultId, 'csv')).body, before)

    const receivableTeam = await db.team.create({ data: { projectId: project.id } })
    const receivableScope = { organizationId: org.id, teamId: receivableTeam.id }
    await db.teamMember.create({ data: { teamId: receivableTeam.id, userId: user.id } })
    const receivableActor = await actorFor(receivableTeam.id)
    for (const action of ['view', 'create'] as const)
      await createPolicyRule(db, { organizationId: org.id, scope: 'team', scopeId: receivableTeam.id, action,
        resourceType: 'finance_cash', effect: 'allow', createdBy: user.id,
        bindings: [{ actorType: 'user', actorId: user.id }] })
    const receivableKey = randomUUID()
    const receivableLedger = await db.financeNativeLedger.create({ data: { id: randomUUID(), ...receivableScope } })
    requestActor = receivableActor
    const readReceivablesOnly = () => app.inject(basePath + '?' + new URLSearchParams(period))
    const beforeGrants = await readReceivablesOnly()
    assert.equal(beforeGrants.statusCode, 200, beforeGrants.body)
    assert.equal(beforeGrants.json().data.canExport, false)
    await grantReceivableReads(receivableTeam.id)
    const reportBeforeFirstFreeze = await readReceivablesOnly()
    assert.equal(reportBeforeFirstFreeze.statusCode, 200, reportBeforeFirstFreeze.body)
    assert.equal(reportBeforeFirstFreeze.json().data.canExport, true)
    assert.deepEqual(reportBeforeFirstFreeze.json().data.balances, [])
    assert.equal(await db.financeCashBook.count({ where: receivableScope }), 0)
    const firstRun = () => app.inject({ method: 'POST', url: basePath + '/exports',
      headers: { origin: 'https://nessie.test', 'content-type': 'application/json' },
      payload: { key: receivableKey, command: period } })
    const [receivableExport, repeatedReceivableExport] = await Promise.all([firstRun(), firstRun()])
    assert.equal(receivableExport.statusCode, 200, receivableExport.body)
    assert.equal(repeatedReceivableExport.statusCode, 200, repeatedReceivableExport.body)
    assert.deepEqual(receivableExport.json(), repeatedReceivableExport.json())
    assert.equal(await db.financeCashBook.count({ where: receivableScope }), 1)
    const isolated = await download(receivableExport.json().data.resultId, 'json')
    assert.equal(isolated.statusCode, 200, isolated.body)
    assert.equal(isolated.json().receivables?.ledgerId, receivableLedger.id)
    assert.deepEqual(isolated.json().accounts, [])
    await db.financeCashReportExport.deleteMany({ where: { book: receivableScope } })
  } finally {
    await db.financeCashReportExport.deleteMany({ where: { bookId: book.id } })
    await db.financeCashStatement.deleteMany({ where: { bookId: book.id } })
    // Self-references forbid deleting an original before its retained reversal.
    await db.financeCashEntry.deleteMany({ where: { bookId: book.id, reversesId: { not: null } } })
    await db.financeCashEntry.deleteMany({ where: { bookId: book.id } })
    // Cash-ledger history and rate revisions are durable, so the isolated database owns the remaining fixtures.
    await db.$disconnect()
  }
})
