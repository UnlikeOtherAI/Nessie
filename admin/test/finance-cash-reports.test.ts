import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceCashReportPageSchema } from '@nessie/schemas/finance-cash-reports'
import { cashBalancesModel, cashReportFormModel, cashReportModel } from '../src/facades/finance-cash-reports/model'

const id = '8d4130bc-d699-4cd2-942d-8d65791f3e7d'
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
