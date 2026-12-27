import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceCashReportPageSchema } from '@nessie/schemas/finance-cash-reports'
import { GeneralLedgerHistoryQuerySchema } from '@nessie/schemas/finance-general-ledger'
import { FinanceLedgerActivitySchema } from '@nessie/schemas/finance-general-ledger-statements'
import {
  applyLedgerPeriod, ledgerActivityJournalPath, ledgerActivityMode, ledgerActivityModel,
  ledgerPeriodFormModel, ledgerStatementSelection,
} from '../src/components/features/finance/cash/ledger-statement-model'
import { cashBalancesModel, cashReportFormModel, cashReportModel } from '../src/facades/finance-cash-reports/model'
import { accountantModelFor } from '../src/facades/finance-cash-reports/api'

const id = '8d4130bc-d699-4cd2-942d-8d65791f3e7d'

test('a month without the chosen country package falls back to the internal accountant package', () => {
  // National packages start in 2026, so December 2025 has only the internal one.
  assert.equal(accountantModelFor('2026-02', 'accountant-cz')?.id, 'accountant-cz')
  assert.equal(accountantModelFor('2025-12', 'accountant-cz')?.id, 'internal')
  assert.equal(accountantModelFor('2026-02', 'internal')?.id, 'internal')
  assert.equal(accountantModelFor('', 'internal'), undefined)
})
test('catalogue tables preserve original money, missing-rate labels and scoped source doorways', () => {
  const period = { since: '2026-02-01', until: '2026-02-28', currency: 'GBP' as const }
  const balances = [{ currency: 'EUR', amount: '1234.05' }]
  const report = FinanceCashReportPageSchema.parse({
    organizationId: id, teamId: id, period, balances, totals: [{ currency: 'EUR', incoming: '2.05', outgoing: '0.00', net: '2.05' }],
    reporting: { currency: 'GBP', incoming: '0.00', outgoing: '0.00', net: '0.00' },
    excludedMissingRate: 1, excludedOutOfRange: 0, page: 1, total: 1, canExport: true, exports: [],
    sources: [{ id, accountId: id, account: 'Cash account', description: 'Saved sale', date: period.until, currency: 'EUR',
      amount: '2.05', flow: 'receipts', reversesId: null, receiptId: null, transferKey: null, reportAmount: null,
      rate: null, exclusion: 'missing_rate' }],
  })
  const model = cashReportModel(report, 'en-GB', key => key)
  assert.equal(model.sources.rows[0]?.id, '/finance/live/cash/transactions/' + id)
  assert.ok(model.sources.rows[0]?.cells.includes('2.05 EUR'))
  assert.ok(model.sources.rows[0]?.cells.includes('cashReports.missing_rate'))
  assert.deepEqual(cashReportFormModel(period, key => key).fields.map(field => field.control), ['calendar', 'calendar', 'choice'])
  assert.match(cashBalancesModel(report.balances, period.until, 'en-GB', key => key).facts[0]!.value, /1,234\.05 EUR/)
})

test('statement periods project calendar fields and replace the date selection and pin together', () => {
  const period = { from: '2026-02-01', until: '2026-02-28' }
  const params = new URLSearchParams({ ...period, view: 'accounting', statement: 'profit_and_loss',
    bookId: id, throughSequence: '15', account: id, mode: 'period', activityPage: '2' })
  const selected = ledgerStatementSelection(params, '2026-03-01')
  assert.equal(selected.activity?.query.page, 2)
  assert.equal(ledgerStatementSelection(params, '2026-03-02').key, selected.key)
  const edited = { ...period, until: '2026-02-27' }
  assert.deepEqual(ledgerPeriodFormModel(edited, key => key).fields.map(field => [field.control, field.value]),
    [['calendar', period.from], ['calendar', edited.until]])
  assert.deepEqual(Object.fromEntries(applyLedgerPeriod(params, edited)!), {
    ...edited, view: 'accounting', statement: 'profit_and_loss',
  })
  assert.equal(params.get('throughSequence'), '15')
  assert.equal(applyLedgerPeriod(params, { from: period.until, until: period.from }), null)
  params.set('account', 'not-an-account')
  assert.equal(ledgerStatementSelection(params, '2026-03-01').activity, null)
})

test('statement activity projects each amount and passes its validated selection to journals', () => {
  const journalId = '81f4e9a6-bb5e-4c0e-851a-40ed045d2640'
  const range = { from: '2026-02-01', until: '2026-02-28', throughSequence: '15' }
  const activity = FinanceLedgerActivitySchema.parse({
    organizationId: id, teamId: id, bookId: id, currency: 'GBP', ...range,
    account: { id, code: '5000', name: 'Office expenses', kind: 'expense', debit: '47.00', credit: '7.00',
      periodDebit: '17.00', periodCredit: '7.00', closingDebit: '40.00', closingCredit: '0.00',
      periodAmount: '10.00', priorAmount: '30.00', closingAmount: '40.00' },
    mode: 'period', page: 1, hasNext: false,
    entries: [{ id: journalId + ':1', sequence: '14', journalId, date: '2026-02-21', memo: 'Removed duplicate',
      side: 'credit', amount: '7.00', reversesId: id }],
  })
  assert.deepEqual(ledgerActivityMode,
    { trial_balance: 'closing', profit_and_loss: 'period', balance_sheet: 'closing', earnings: 'prior' })
  for (const [mode, amount] of [['closing', '40.00'], ['period', '10.00'], ['prior', '30.00']] as const) {
    const model = ledgerActivityModel({ ...activity, mode }, 'en-GB', key => key)
    assert.equal(model.amount, amount + ' GBP')
    assert.equal(model.period, 'ledgerStatements.activityPeriod.' + mode)
  }
  const journal = new URL(ledgerActivityJournalPath(activity, journalId + ':1')!, 'http://localhost')
  assert.equal(journal.pathname, '/finance/live/general-ledger/journals/' + journalId)
  const query = GeneralLedgerHistoryQuerySchema.parse(Object.fromEntries(journal.searchParams))
  assert.deepEqual(query, { accountId: id, ...range })
  assert.equal(ledgerActivityJournalPath(activity, 'missing-line'), null)
})
