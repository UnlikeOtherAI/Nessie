import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { GeneralLedgerJournalSchema, type GeneralLedgerCommand, type GeneralLedgerLine }
  from '@nessie/schemas/finance-general-ledger'
import { FinanceLedgerActivitySchema, FinanceLedgerStatementSchema } from '@nessie/schemas/finance-general-ledger-statements'
import Fastify from 'fastify'
import { registerGeneralLedgerRoutes } from '../src/routes/finance-general-ledger.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPolicyRule } from '../src/services/policy-rules.js'
import { seedLedgerAccounts } from './finance-ledger-accounts.fixture.js'
import { admitLocalFinanceHuman } from './finance-authority.fixture.js'

test('February statements for a posted general ledger', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const user = await prisma.user.create({ data: { superAdmin: true } })
  const org = await prisma.organization.create({ data: {} })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Statement handoff' } })
  const team = await prisma.team.create({ data: { projectId: project.id } })
  const other = await prisma.team.create({ data: { projectId: project.id } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  for (const teamId of [team.id, other.id]) {
    await prisma.teamMember.create({ data: { teamId, userId: user.id } })
    for (const action of ['view', 'create'] as const) await createPolicyRule(prisma, {
      organizationId: org.id, scope: 'team', scopeId: teamId, resourceType: 'finance_cash', action,
      effect: 'allow', createdBy: user.id, bindings: [{ actorType: 'user', actorId: user.id }],
    })
  }
  const actorFor = (teamId: string) => admitLocalFinanceHuman(prisma, AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id }, tenant: { organizationId: org.id, teamId },
    actionContext: { requestId: randomUUID() },
  }))
  let requestActor = await actorFor(team.id)
  const app = Fastify()
  t.after(() => app.close())
  const deps = { prisma, requireActorContext: () => requestActor, requireUserActor: () => true,
    allowedCorsOrigins: new Set(['https://nessie.test']), config: { mode: 'local' },
    parseHeaderValue: (value: unknown) => typeof value === 'string' ? value : null,
    isJsonContentType: () => true } as unknown as RouteDeps
  registerGeneralLedgerRoutes(app, deps)
  const base = '/api/v1/finance/general-ledger'
  const from = '2026-02-01', until = '2026-02-28'
  const period = new URLSearchParams({ from, until })
  const reports = base + '/reports'
  const beforeSetup = await app.inject(reports + '?' + period)
  assert.equal(beforeSetup.statusCode, 200, beforeSetup.body)
  assert.equal(beforeSetup.json().data.statement, null)
  const save = async (command: GeneralLedgerCommand): Promise<string> => {
    const response = await app.inject({ method: 'POST', url: base,
      headers: { origin: 'https://nessie.test', 'content-type': 'application/json' },
      payload: { key: randomUUID(), command },
    })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data.id
  }
  await save({ action: 'setup', currency: 'GBP', opensOn: '2026-01-01' })
  const bank = await save({ action: 'account', code: '1000', name: '=Bank', kind: 'asset' })
  const { debtor, vat, payable, equity, income, expense } = await seedLedgerAccounts(prisma, { organizationId: org.id, teamId: team.id }, user.id, {
    debtor: { code: '1100', name: 'Receivables', kind: 'asset' },
    vat: { code: '2100', name: 'VAT payable', kind: 'liability' },
    payable: { code: '2200', name: 'Trade payables', kind: 'liability' },
    equity: { code: '3000', name: 'Contributed capital', kind: 'equity' },
    income: { code: '4000', name: 'Sales', kind: 'income' },
    expense: { code: '5000', name: 'Office expenses', kind: 'expense' },
  })
  const line = (accountId: string, side: GeneralLedgerLine['side'], amount: string): GeneralLedgerLine =>
    ({ accountId, side, amount })
  const post = (date: string, memo: string, lines: GeneralLedgerLine[],
    kind: Extract<GeneralLedgerCommand, { action: 'post' }>['kind'] = 'manual') =>
    save({ action: 'post', date, memo, lines, kind })
  await post('2026-01-01', 'Opening balances', [line(bank, 'debit', '1000.00'), line(equity, 'credit', '1000.00')], 'opening')
  await post('2026-01-31', 'January invoice', [line(debtor, 'debit', '120.00'),
    line(income, 'credit', '100.00'), line(vat, 'credit', '20.00')], 'accrual')
  const payment = await post(from, 'Part payment', [line(bank, 'debit', '60.00'), line(debtor, 'credit', '60.00')])
  await post(until, 'February costs', [line(expense, 'debit', '40.00'), line(payable, 'credit', '40.00')], 'accrual')
  const duplicate = await post('2026-02-20', 'Duplicate costs',
    [line(expense, 'debit', '7.00'), line(payable, 'credit', '7.00')])
  const correction = await save({ action: 'reverse', journalId: duplicate, date: '2026-02-21', memo: 'Removed the duplicate' })
  await post('2026-03-01', 'March cash sale', [line(bank, 'debit', '200.00'), line(income, 'credit', '200.00')])
  const read = async () => {
    const result = await app.inject(reports + '?' + period)
    assert.equal(result.statusCode, 200, result.body)
    return FinanceLedgerStatementSchema.parse(result.json().data.statement)
  }
  const statement = await read()
  const pinned = new URLSearchParams({
    from, until, bookId: statement.bookId, throughSequence: statement.throughSequence,
  })
  const download = (format: 'csv' | 'json') => app.inject(reports + '/exports/' + format + '?' + pinned)
  const activityUrl = (id: string, mode: string) =>
    reports + '/accounts/' + id + '?' + pinned + '&mode=' + mode
  const journal = async (id: string) => {
    const response = await app.inject(base + '/journals/' + id + '?throughSequence=' + statement.throughSequence)
    assert.equal(response.statusCode, 200, response.body)
    return GeneralLedgerJournalSchema.parse(response.json().data).journal
  }
  await t.test('the three statements reconcile to the closing and prior-period journal entries', async () => {
    assert.deepEqual(statement.trialBalance, { debit: '1160.00', credit: '1160.00' })
    assert.deepEqual(statement.profitAndLoss, { income: '0.00', expense: '40.00', net: '-40.00' })
    assert.deepEqual(statement.balanceSheet, { assets: '1120.00', liabilities: '60.00', equity: '1000.00',
      priorEarnings: '100.00', periodEarnings: '-40.00', liabilitiesAndEquity: '1120.00' })
    const [bankDetail, priorActivity, reversalJournal, originalJournal] = await Promise.all([
      app.inject(activityUrl(bank, 'closing')), app.inject(activityUrl(income, 'prior')),
      journal(correction), journal(duplicate),
    ])
    assert.equal(bankDetail.statusCode, 200, bankDetail.body)
    const bankActivity = FinanceLedgerActivitySchema.parse(bankDetail.json().data)
    assert.equal(bankActivity.account.closingAmount, '1060.00')
    assert.equal(bankActivity.entries.length, 2)
    assert.equal(bankActivity.entries[0]?.journalId, payment)
    assert.equal(FinanceLedgerActivitySchema.parse(priorActivity.json().data).entries[0]?.amount, '100.00')
    assert.equal(reversalJournal.reversesId, duplicate)
    assert.equal(originalJournal.reversedById, correction)
  })
  await t.test('a late posting updates the current statement and preserves pinned exports and activity', async () => {
    const [csv, json, expenseDetail] = await Promise.all([
      download('csv'), download('json'), app.inject(activityUrl(expense, 'period')),
    ])
    assert.equal(csv.statusCode, 200, csv.body)
    assert.equal(csv.headers['cache-control'], 'private, no-store')
    assert.ok(csv.body.startsWith('\ufeffstatement,'))
    assert.match(csv.body, /"'=Bank"/)
    assert.match(csv.body, /"trial_balance","total","","","","","GBP","1160\.00","1160\.00"/)
    assert.match(csv.body, /"profit_and_loss","net","","","","","GBP","","","-40\.00"/)
    assert.match(csv.body, /"balance_sheet","prior_earnings","","","","","GBP","","","100\.00"/)
    assert.match(csv.body, /"balance_sheet","liabilities_and_equity","","","","","GBP","","","1120\.00"/)
    assert.deepEqual(json.json(), statement)
    const expenseActivity = FinanceLedgerActivitySchema.parse(expenseDetail.json().data)
    const reversal = expenseActivity.entries.find(entry => entry.journalId === correction)
    assert.equal(reversal?.reversesId, duplicate)
    assert.equal(reversal?.amount, '7.00')
    await post(until, 'Late input for February', [line(expense, 'debit', '5.00'), line(payable, 'credit', '5.00')])
    const [current, pinnedCsv, pinnedJson, pinnedActivity] = await Promise.all([
      read(), download('csv'), download('json'), app.inject(activityUrl(expense, 'period')),
    ])
    assert.equal(current.profitAndLoss.net, '-45.00')
    assert.equal(pinnedCsv.body, csv.body)
    assert.deepEqual(pinnedJson.json(), statement)
    assert.equal(pinnedActivity.body, expenseDetail.body)
  })
  await t.test('the other team cannot read pinned downloads or account activity', async () => {
    requestActor = await actorFor(other.id)
    const [csv, bankDetail] = await Promise.all([download('csv'), app.inject(activityUrl(bank, 'closing'))])
    assert.equal(csv.statusCode, 404)
    assert.equal(bankDetail.statusCode, 404)
  })
})
