import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import AdmZip from 'adm-zip'
import Fastify from 'fastify'
import { Readable } from 'node:stream'
import { createReceiptFiles } from './finance-cash-files.fixture.js'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { cashDate } from '@nessie/schemas/finance-cash'
import { effectiveAccountantModels, FinanceCashExportSnapshotSchema, FinanceCashReportQuerySchema } from '@nessie/schemas/finance-cash-reports'
import { collectPeriodFiles } from '../src/services/finance-accountant-package/period-evidence.js'
import { cashExportCsv, cashCsvText } from '../src/services/finance-cash-reports/csv.js'
import { cashExportDocument, freezeCashReport, readCashHome, readCashOverview, readCashReport,
  readFrozenCashReport } from '../src/services/finance-cash-reports/service.js'
import { cashReportEffectiveThrough } from '../src/services/finance-cash-reports/sections.js'
import { registerFinanceCashReportRoutes } from '../src/routes/finance-cash-reports.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule, deletePolicyRule } from '../src/services/policy-rules.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'
import { fenceTransactionBoundary } from './finance-native-commit-fence.fixture.js'
import { nativeReadDbAvailable, nativeReadFixture } from './finance-native-read.fixture.js'

test('report selection rejects backwards periods and protects spreadsheet labels', () => {
  assert.equal(FinanceCashReportQuerySchema.safeParse({ since: '2024-01-01', until: '2023-12-31' }).success, false)
  assert.equal(FinanceCashReportQuerySchema.parse({ since: '2024-01-01', until: '2024-01-31', page: '2' }).page, 2)
  for (const label of ['=1+1', '  +1', '\t@SUM(2)', '\rformula', '-2024 cash', '\ufeff=1']) {
    assert.equal(cashCsvText(label), "'" + label)
  }
  assert.equal(cashCsvText('Plain "quoted" pen'), 'Plain "quoted" pen')
})

test('receivables use the local end of the cash report date, including DST', () => {
  const after = new Date('2026-11-03T00:00:00.000Z')
  const spring = cashReportEffectiveThrough('2026-03-29', 'Europe/London', after)
  assert.equal(spring, '2026-03-29T22:59:59.999Z')
  assert.ok('2026-03-29T22:30:00.000Z' <= spring)
  assert.ok('2026-03-29T23:00:00.000Z' > spring)
  assert.equal(cashReportEffectiveThrough('2026-10-25', 'Europe/Prague', after), '2026-10-25T22:59:59.999Z')
  assert.equal(cashReportEffectiveThrough('2026-03-29', 'UTC', after), '2026-03-29T23:59:59.999Z')
  const during = new Date('2026-03-29T22:50:00.000Z')
  assert.equal(cashReportEffectiveThrough('2026-03-29', 'Europe/London', during), during.toISOString())
})

test('cash exports across the Prague business-day boundary', { skip: !nativeReadDbAvailable }, async t => {
  const n = await nativeReadFixture(t)
  // Both reports read the same legally finalized invoice. 23:30 UTC on January 5 is January 6 in Prague.
  const invoice = await n.invoice(undefined, 'record-1', 'GBP', '2026-01-05T23:30:00.000Z')
  const scope = { organizationId: n.f.org.id, teamId: n.f.team.id }
  for (const action of ['view', 'create'] as const) {
    await createPolicyRule(n.f.prisma, { organizationId: scope.organizationId, scope: 'team', scopeId: scope.teamId,
      action, resourceType: 'finance_cash', effect: 'allow', createdBy: n.actor.actor.actorId,
      bindings: [{ actorType: 'user', actorId: n.actor.actor.actorId }] })
  }
  const book = await n.f.prisma.financeCashBook.create({ data: { ...scope, reportingTimezone: 'Europe/Prague' } })
  const freeze = async (until: string) => {
    const result = await freezeCashReport(n.f.prisma, n.actor, randomUUID(), { since: '2026-01-01', until })
    const snapshot = await readFrozenCashReport(n.f.prisma, scope, n.actor, result.resultId)
    assert.ok(snapshot.receivables)
    return snapshot.receivables
  }
  try {
    await t.test('the January 5 export excludes an invoice finalized after local midnight', async () => {
      const section = await freeze('2026-01-05')
      assert.equal(section.effectiveThrough, '2026-01-05T22:59:59.999Z')
      assert.deepEqual(section.invoices, [])
    })
    await t.test('the January 6 export includes the invoice and only allocations effective by its cutoff', async () => {
      const payment = await n.settlement()
      const applied = await n.allocate(invoice.id, payment.id, '25.00', 'settlement', '2026-01-06')
      const reversed = await n.reverse(applied.id, '2026-01-07')
      const later = await n.allocate(invoice.id, payment.id, '10.00', 'settlement', '2026-01-07')
      const section = await freeze('2026-01-06')
      assert.equal(section.effectiveThrough, '2026-01-06T22:59:59.999Z')
      assert.ok(applied.receipt.effectiveAt <= section.effectiveThrough)
      assert.ok(reversed.effectiveAt > section.effectiveThrough)
      assert.ok(later.receipt.effectiveAt > section.effectiveThrough)
      assert.deepEqual(section.invoices.map(({ id, gross, payments, credits, outstanding }) =>
        ({ id, gross, payments, credits, outstanding })),
      [{ id: invoice.id, gross: '120.00', payments: '25.00', credits: '0.00', outstanding: '95.00' }])
    })
  } finally { await n.f.prisma.financeCashReportExport.deleteMany({ where: { bookId: book.id } }) }
})

async function cashReportWorld(t: test.TestContext) {
  const db = new PrismaClient()
  const user = await db.user.create({ data: { superAdmin: true } })
  const org = await db.organization.create({ data: {} })
  const project = await db.project.create({ data: { organizationId: org.id, name: 'Cash period reporting' } })
  const team = await db.team.create({ data: { projectId: project.id } })
  const otherTeam = await db.team.create({ data: { projectId: project.id } })
  const scope = { organizationId: org.id, teamId: team.id }
  const otherScope = { organizationId: org.id, teamId: otherTeam.id }
  assert.deepEqual(await readCashHome(db, scope), { ...scope, started: false, awaitingEntry: 0, unmatchedLines: 0 })
  const period = { since: '2024-02-01', until: '2024-02-29', currency: 'GBP' as const }
  const book = await db.financeCashBook.create({ data: { ...scope, reportingTimezone: 'Europe/Prague' } })
  const otherBook = await db.financeCashBook.create({ data: otherScope })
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
  const stored = await createReceiptFiles(db)
  t.after(stored.close)
  const deps = { prisma: db, fileService: stored.files,
    requireActorContext: () => requestActor, requireUserActor: () => true,
    allowedCorsOrigins: new Set(['https://nessie.test']), config: { mode: 'local' },
    parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true } as unknown as RouteDeps
  registerFinanceCashReportRoutes(app, deps)
  const basePath = '/api/v1/finance/cash/reports'
  t.after(async () => {
    await db.financeCashReportExport.deleteMany({ where: { bookId: book.id } })
    await db.financeCashStatement.deleteMany({ where: { bookId: book.id } })
    // Self-references forbid deleting an original before its retained reversal.
    await db.financeCashEntry.deleteMany({ where: { bookId: book.id, reversesId: { not: null } } })
    await db.financeCashEntry.deleteMany({ where: { bookId: book.id } })
    // Cash-ledger history and rate revisions are durable, so the isolated database owns the remaining fixtures.
    await db.$disconnect()
  })
  const download = (id: string, format: 'json' | 'csv') => app.inject(basePath + '/exports/' + id + '/' + format)
  const grantReceivableReads = (teamId: string) =>
    Promise.all((['finance_invoice', 'finance_credit', 'finance_settlement'] as const).map(resourceType =>
      createPolicyRule(db, { organizationId: org.id, scope: 'team', scopeId: teamId,
        action: 'view', resourceType, effect: 'allow', createdBy: user.id,
        bindings: [{ actorType: 'user', actorId: user.id }] })))
  return { db, user, org, project, team, scope, otherScope, period, book, otherBook, actor, otherActor,
    files: stored.files, actorFor, download, app, basePath, grantReceivableReads,
    selectActor: (value: typeof actor) => { requestActor = value } }
}

test('cash reports freeze exact currency exclusions, transfers and original download bytes', { skip: !process.env.DATABASE_URL }, async t => {
  const { db, user, scope, otherScope, period, book, otherBook, actor, otherActor, download } = await cashReportWorld(t)
  const openedOn = cashDate('2024-01-01')
  const base = { bookId: book.id, currency: 'GBP', openedOn }
  const till = await db.financeCashAccount.create({ data: { ...base, name: '=Till', opening: '10.00' } })
  const reserve = await db.financeCashAccount.create({ data: { ...base, name: 'Archived', opening: '0',
    archivedAt: cashDate('2024-02-10') } })
  const euro = await db.financeCashAccount.create({ data: { ...base, name: 'Euro', opening: '1',
    currency: 'EUR' } })
  const dollar = await db.financeCashAccount.create({ data: { ...base, name: 'Dollar', opening: '35',
    openedOn: cashDate(period.since), currency: 'USD' } })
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
  const compensation = await entry(till.id, period.since, '-5', { reversesId: prior.id })
  const originalFx = await entry(euro.id, '2024-01-20', '10')
  const fxCompensation = await entry(euro.id, period.since, '-10', { reversesId: originalFx.id })
  const noRateOriginal = await entry(euro.id, '2024-01-21', '4')
  const noRateCompensation = await entry(euro.id, '2024-02-02', '-4', { reversesId: noRateOriginal.id })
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
  await entry(euro.id, period.until, '13')
  await entry(euro.id, '2024-03-01', '1000')
  await db.financeExchangeRate.createMany({ data: [
    ['2024-01-20', '0.8'], ['2024-02-01', '0.9'], ['2024-02-02', '0.9'], ['2024-02-07', '0.5'],
  ].map(([date, rate]) => ({ bookId: book.id, fromCurrency: 'EUR', toCurrency: 'GBP',
    effectiveOn: cashDate(date!), rate: rate!, source: 'Bank invoice', revision: 1 })) })
  const original = Buffer.from('statement')
  const importFile = await db.financeCashStatement.create({ data: {
    bookId: book.id, accountId: till.id, endOn: cashDate('2024-02-28'), closingAmount: '6', original,
    filename: 'test.csv', contentHash: createHash('sha256').update(original).digest('hex'), importedBy: user.id,
  } })
  const receiptBytes = Buffer.from('%PDF-1.7\nTill slip')
  const receipt = { bookId: book.id, original: receiptBytes, originalSha256: createHash('sha256').update(receiptBytes).digest('hex'),
    label: 'Till slip', issuedOn: openedOn, currency: 'GBP',
    amount: '1', filename: 'receipt.pdf', mime: 'application/pdf' }
  await db.financeCashReceipt.createMany({ data: [receipt, { ...receipt, voidedAt: new Date() }] })
  await db.financeCashStatementLine.create({ data: { bookId: book.id, accountId: till.id, externalId: randomUUID(),
    bookedOn: openedOn, description: 'Unmatched transfer', amount: '1' } })
  assert.deepEqual(await readCashHome(db, scope), { ...scope, started: true, awaitingEntry: 1, unmatchedLines: 1 })
  assert.deepEqual(await readCashHome(db, otherScope), { ...otherScope, started: true, awaitingEntry: 0, unmatchedLines: 0 })
  const overview = await readCashOverview(db, scope, new Date('2024-02-28T23:30:00.000Z'))
  assert.equal(overview.through, '2024-02-29')
  assert.deepEqual(overview.balances, [{ currency: 'EUR', amount: '17.00' },
    { currency: 'GBP', amount: '34.00' }, { currency: 'USD', amount: '35.00' }])
  const report = await readCashReport(db, actor, scope, period, { page: 1, flow: 'receipts', sourceCurrency: 'GBP' })
  assert.equal(report.total, 1)
  assert.equal(report.sources[0]?.id, compensation.id)
  assert.deepEqual(report.totals, [{ currency: 'EUR', incoming: '2.00', outgoing: '0.00', net: '2.00' },
    { currency: 'GBP', incoming: '-5.00', outgoing: '2.00', net: '-7.00' }])
  assert.deepEqual(report.reporting, { currency: 'GBP', incoming: '-11.50', outgoing: '2.00', net: '-13.50' })
  assert.equal(report.excludedMissingRate, 2)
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
  assert.equal(frozen.version, 2)
  assert.equal(frozen.accounts.length, 30)
  assert.equal(frozen.sources.length, 508)
  assert.equal(frozen.reportingTimezone, 'Europe/Prague')
  assert.deepEqual(frozen.periodOpeningBalances, [
    { currency: 'EUR', amount: '15.00' }, { currency: 'GBP', amount: '41.00' }, { currency: 'USD', amount: '0.00' },
  ])
  const fxReversal = frozen.sources.find(source => source.id === fxCompensation.id)
  assert.equal(fxReversal?.date, period.since)
  assert.equal(fxReversal?.reportAmount, '-8.00')
  assert.equal(fxReversal?.rate?.date, '2024-01-20')
  assert.equal(frozen.sources.find(source => source.id === noRateCompensation.id)?.exclusion, 'missing_rate')
  assert.deepEqual(frozen.accounts.find(account => account.id === till.id), {
    id: till.id, name: '=Till', openedOn: '2024-01-01', currency: 'GBP',
    opening: '10.00', periodOpening: '15.00', balance: '-244.00',
  })
  assert.deepEqual(frozen.accounts.find(account => account.id === dollar.id), {
    id: dollar.id, name: 'Dollar', openedOn: period.since, currency: 'USD',
    opening: '35.00', periodOpening: '0.00', balance: '35.00',
  })
  const document = cashExportDocument(frozen)
  assert.equal(document.statements[0]?.closingAmount, '6.00')
  assert.equal(document.statements[0]?.closed, false)
  assert.equal(document.statements[0]?.originalSource, '/api/v1/finance/cash/statements/' + importFile.id + '/original')
  assert.equal(document.sources.find(item => item.id === compensation.id)?.originalSource, '/finance/live/cash/transactions/' + prior.id)
  const before = cashExportCsv(frozen)
  assert.ok(before.startsWith('\ufeffrecord,'))
  assert.match(before, /"period_opening_balance","2024-02-01","GBP","","","41\.00"/)
  assert.match(before, /"account_period_opening","2024-02-01","GBP","'=Till","","15\.00"/)
  assert.match(before, /"account_opening","2024-02-01","USD","Dollar","","35\.00"/)
  assert.doesNotMatch(before, /"account_opening","2024-01-01"/)
  const { periodOpeningBalances, reportingTimezone, accounts, ...legacySections } = frozen
  assert.ok(periodOpeningBalances.length > 0)
  assert.equal(reportingTimezone, 'Europe/Prague')
  const legacy = FinanceCashExportSnapshotSchema.parse({ ...legacySections, version: 1,
    accounts: accounts.map(({ periodOpening: _periodOpening, ...account }) => account) })
  assert.deepEqual(Object.keys(cashExportDocument(legacy)), [
    'organizationId', 'teamId', 'period', 'balances', 'totals', 'reporting', 'excludedMissingRate',
    'excludedOutOfRange', 'version', 'savedAt', 'accounts', 'sources', 'receivables', 'statements',
    'payables', 'excludedSections',
  ])
  const legacyCsv = cashExportCsv(legacy)
  assert.ok(legacyCsv.startsWith('record,'))
  assert.match(legacyCsv, /"account_opening","2024-01-01","GBP","'=Till","","10\.00"/)
  assert.doesNotMatch(legacyCsv, /"account_period_opening"|"period_opening_balance"/)
  assert.doesNotMatch(legacyCsv.split('\r\n')[0]!, /voided_on/)
  const voidedBill = { id: randomUUID(), supplierId: randomUUID(), reference: 'B-104',
    supplierName: 'Fixture supplier', currency: 'GBP' as const, issuedOn: period.since,
    dueDate: period.until, amount: '25.00', outstanding: '0.00', receiptId: null, voidedOn: '2024-02-16' }
  const withVoidedBill = cashExportCsv(FinanceCashExportSnapshotSchema.parse({ ...frozen, payables: [voidedBill] }))
  assert.match(withVoidedBill.split('\r\n')[0]!, /,voided_on,rate_date$/)
  assert.match(withVoidedBill.split('\r\n').find(row => row.startsWith('"supplier_bill"'))!,
    /^"supplier_bill","2024-02-01","GBP","Fixture supplier","B-104","25\.00".*"0\.00".*,"2024-02-16",""$/)
  assert.ok(before.includes('"' + "'  =" + '""p,q""\nline"'))
  assert.ok(before.includes('"-5.00"'))
  await entry(till.id, '2024-02-27', '100')
  assert.equal(cashExportCsv(await readFrozenCashReport(db, scope, actor, first.resultId)), before)
  assert.equal((await readCashReport(db, actor, scope, period, { page: 1 })).exports[0]?.id, first.resultId)

  const csv = await download(first.resultId, 'csv')
  assert.equal(csv.statusCode, 200, csv.body.slice(0, 200))
  assert.equal(csv.headers['cache-control'], 'private, no-store')
  assert.equal(csv.body, before)
  assert.deepEqual((await download(first.resultId, 'json')).json(), document)
})

test('cash export history rechecks access after a receivables grant is revoked', { skip: !process.env.DATABASE_URL }, async t => {
  const { db, org, team, book, scope, period, actor, download,
    app, basePath, grantReceivableReads } = await cashReportWorld(t)
  await db.financeCashAccount.create({ data: { bookId: book.id, name: 'Counter till', currency: 'GBP',
    openedOn: cashDate(period.since), opening: '12.50' } })
  const freezeKey = randomUUID()
  const first = await freezeCashReport(db, actor, freezeKey, period)
  const before = cashExportCsv(await readFrozenCashReport(db, scope, actor, first.resultId))
  assert.match(before, /Counter till/)
  const nativeLedgerId = randomUUID()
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
  assert.equal(readable.json().receivables.effectiveThrough, '2024-02-29T22:59:59.999Z')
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

  const createGrant = await db.policyRule.findFirstOrThrow({ where: {
    scopeId: team.id, resourceType: 'finance_cash', action: 'create',
  } })
  await deletePolicyRule(db, createGrant.id, org.id)
  const readOnlyHistory = await readCashReport(db, actor, scope, period, { page: 1 })
  assert.equal(readOnlyHistory.canExport, false)
  assert.deepEqual(readOnlyHistory.exports.map(item => item.id), [first.resultId])
  assert.equal((await download(first.resultId, 'csv')).body, before)
})

test('a receivables-only team creates its first cash book exactly once', { skip: !process.env.DATABASE_URL }, async t => {
  const { db, project, org, user, actorFor, selectActor,
    grantReceivableReads, app, basePath, period, download } = await cashReportWorld(t)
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
  selectActor(receivableActor)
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

})

test('monthly ZIP downloads scoped evidence, reports missing fields and reads the month-end checklist', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const { app, basePath, scope, book, otherBook, db, otherActor, selectActor } = await cashReportWorld(t)
  const original = Buffer.from('%PDF-1.7\nSynthetic accountant evidence')
  const digest = createHash('sha256').update(original).digest('hex')
  const receipt = await db.financeCashReceipt.create({ data: {
    bookId: book.id, issuedOn: cashDate('2024-02-29'), amount: '1234567890123.45', currency: 'EUR',
    label: 'Workshop', original, originalSha256: digest, filename: 'original.pdf', mime: 'application/pdf',
  } })
  await db.financeCashAccount.createMany({ data: [
    { bookId: book.id, name: '=Example', openedOn: cashDate('2024-01-01'), currency: 'GBP', opening: '4.50' },
    { bookId: otherBook.id, name: 'Private sibling team', openedOn: cashDate('2024-01-01'), currency: 'GBP', opening: '2' },
  ] })
  const path = basePath + '/accountant-packages/internal/2024-02'
  const capture = await app.inject(path)
  assert.equal(capture.statusCode, 200, capture.statusCode === 200 ? undefined : capture.body)
  assert.equal(capture.headers['content-type'], 'application/zip')
  assert.equal(capture.headers['cache-control'], 'private, no-store')
  assert.match(String(capture.headers['content-disposition']), /accountant-internal-2024-02-v1.zip/)
  const zip = new AdmZip(capture.rawPayload)
  const manifest = JSON.parse(zip.readAsText('manifest.json'))
  assert.deepEqual(manifest.scope, { ...scope, entityKey: 'default', entityId: null })
  assert.deepEqual(manifest.period, { since: '2024-02-01', until: '2024-02-29' })
  assert.equal(manifest.statutoryFiling, false)
  assert.equal(zip.readAsText('accounts.csv').includes("'=Example"), true)
  assert.equal(zip.readAsText('accounts.csv').includes('Private sibling team'), false)
  assert.equal(JSON.parse(zip.readAsText('receipts.json'))[0].amount, '1234567890123.45')
  assert.deepEqual(zip.readFile('originals/receipts/' + receipt.id + '.pdf'), original)
  assert.equal(manifest.originals[0].sha256, digest)
  assert.ok(manifest.knownGaps.some((g: { requirement: string }) => g.requirement === 'supplier-reference'))
  assert.ok(manifest.knownGaps.some((g: { reason: string }) => g.reason === 'not_admitted'))
  assert.deepEqual((await app.inject(path)).rawPayload, capture.rawPayload)
  const month = await app.inject(basePath + '/month-end/2024-02')
  assert.equal(month.json().data.receipts, 1)
  assert.equal(month.json().data.unmatched, 0)
  const march = await app.inject(basePath + '/month-end/2024-03')
  assert.equal(march.json().data.receipts, 0)
  assert.equal((await app.inject(path + '?teamId=' + otherBook.teamId)).statusCode, 400)
  assert.equal((await app.inject(basePath + '/accountant-packages/internal/2024-13')).statusCode, 400)
  selectActor(otherActor)
  const other = new AdmZip((await app.inject(path)).rawPayload)
  assert.equal(other.readFile('originals/receipts/' + receipt.id + '.pdf'), null)
  assert.deepEqual(JSON.parse(other.readAsText('receipts.json')), [])
})

test('every researched country downloads its own monthly working papers through the reports route', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const { app, basePath, scope } = await cashReportWorld(t)
  const models = effectiveAccountantModels('2026-11').filter(model => model.country)
  assert.equal(models.length, 28)
  for (const model of models) await t.test(model.id, async () => {
    const response = await app.inject(basePath + '/accountant-packages/' + model.id + '/2026-11')
    assert.equal(response.statusCode, 200, model.id)
    const zip = new AdmZip(response.rawPayload)
    const manifest = JSON.parse(zip.readAsText('manifest.json'))
    assert.deepEqual(manifest.scope, { ...scope, entityKey: 'default', entityId: null })
    assert.deepEqual(manifest.accountantReview, model.accountantReview)
    assert.equal(manifest.statutoryFiling, false)
    for (const part of model.parts) assert.ok(zip.getEntry(part.filename), part.filename)
  })
  assert.equal((await app.inject(basePath + '/accountant-packages/accountant-gb/2025-11')).statusCode, 404)
})

test('a filing acknowledgement belongs to its selected month and keeps its source ticket access', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const { app, basePath, scope, db, user, actor, otherActor, selectActor, files } = await cashReportWorld(t)
  const ticket = await db.task.create({ data: { ...scope, title: 'Filing acknowledgement' } })
  const original = Buffer.from('\ufeff<?xml version="1.0"?>\r\n<Receipt>Übermittlung</Receipt>\r\n')
  const { attachment } = await files.store({ organizationId: scope.organizationId, uploaderId: user.id,
    attribution: { ...scope, userId: user.id, actorId: user.id, actorType: 'user' },
    scope: { teamId: scope.teamId }, filename: 'submission.xml', mime: 'text/xml',
    body: Readable.from([original]),
    onStored: async (tx, file) => {
      await tx.attachment.update({ where: { id: file.id }, data: { taskId: ticket.id } })
    } })
  const path = 'originals/period/' + attachment.id + '.xml'
  const link = () => app.inject({ method: 'POST', url: basePath + '/month-end/2024-02/evidence',
    headers: { origin: 'https://nessie.test', 'content-type': 'application/json' },
    payload: { attachmentId: attachment.id, ticketId: ticket.id } })
  const archive = async (month: string) => {
    const res = await app.inject(basePath + '/accountant-packages/internal/' + month)
    assert.equal(res.statusCode, 200, res.statusCode === 200 ? undefined : res.body)
    return new AdmZip(res.rawPayload)
  }
  selectActor(otherActor)
  assert.notEqual((await link()).statusCode, 200)
  selectActor(actor)
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await link()
    assert.equal(result.statusCode, 200, result.body)
  }
  const captured = await archive('2024-02')
  assert.deepEqual(captured.readFile(path), original)
  assert.deepEqual(JSON.parse(captured.readAsText('manifest.json')).originals, [{
    source: 'period', id: attachment.id, filename: path, originalFilename: 'submission.xml', mime: 'text/xml',
    bytes: original.length, sha256: createHash('sha256').update(original).digest('hex'),
  }])
  assert.deepEqual(JSON.parse(captured.readAsText('receipts.json')), [])
  const unexpected = async () => { assert.fail('The source belongs to another month or team') }
  await collectPeriodFiles(db, actor, '2024-03', unexpected)
  await collectPeriodFiles(db, otherActor, '2024-02', unexpected)
})
