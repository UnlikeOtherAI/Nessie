import assert from 'node:assert/strict'
import test from 'node:test'
import { financeSettingsPath } from '../src/navigation/finance-settings-paths'
import { financeHelpPage } from '../src/facades/finance-help/pages'
import { isPrivateFinanceSiteAgentRoute } from '../src/lib/site-agent-page'
import { bankProposalModel, bankSum, orderBankMatchEntries } from '../src/facades/finance-cash/bank-model'

test('a combined bank match totals saved amounts exactly in each currency precision', () => {
  assert.equal(bankSum('GBP', ['-100.00', '-2.00']), '-102.00')
  assert.equal(bankSum('GBP', ['0.10', '0.20', '-0.31']), '-0.01')
  assert.equal(bankSum('GBP', []), '0.00')
  assert.equal(bankSum('JPY', ['19000', '-1']), '18999')
  assert.equal(bankSum('KWD', ['999999999999999999.999', '-0.001', '0.002']), '1000000000000000000.000')
})

test('bank match comparisons order both groups by their saved facts regardless of input order', () => {
  const sameDay = { description: 'Reserve transfer', date: '2026-11-27', currency: 'GBP' } as const
  const bigger = { ...sameDay, id: 'b', amount: '-999999999999999999.99' }
  const smaller = { ...sameDay, id: 'a', amount: '-999999999999999999.98' }
  const older = { ...smaller, id: 'c', date: '2026-11-26' }
  const entries = [smaller, bigger, older]
  assert.deepEqual(orderBankMatchEntries(entries), [older, bigger, smaller])
  assert.deepEqual(orderBankMatchEntries([...entries].reverse()), [older, bigger, smaller])
  assert.deepEqual(entries, [smaller, bigger, older])
})

test('a proposed statement change shows what approval would record', () => {
  const facts = { accountId: '10000000-0000-4000-8000-000000000001', accountName: 'Current', currency: 'GBP',
    statementId: '10000000-0000-4000-8000-000000000002', revision: 1, filename: 'bank.csv', endDate: '2026-11-30',
    closingAmount: '98.00', recordedBalance: '99.50', difference: '0.00' } as const
  const t = (key: string) => key
  const corrected = bankProposalModel({ ...facts, action: 'statementCorrect', reason: 'Bank reissued it',
    nextEndDate: '2026-11-30', nextClosingAmount: '99.50' }, 'en-GB', t)
  assert.equal(corrected.title, 'bank.action.correct')
  assert.deepEqual(corrected.facts.map(fact => fact.value),
    ['Current', '30 Nov 2026', '98.00 GBP → 99.50 GBP', '99.50 GBP', '0.00 GBP', 'Bank reissued it'])
  const closing = bankProposalModel({ ...facts, action: 'statementClose' }, 'en-GB', t)
  assert.deepEqual(closing.facts.map(fact => fact.label), ['cash.account', 'bank.endDate', 'bank.closingAmount',
    'bank.recordedBalance', 'bank.difference'])
})

test('bank configuration and old issuer links resolve to private team Finance settings', () => {
  assert.equal(financeSettingsPath('banks'), '/admin/finance')
  assert.equal(financeSettingsPath('issuer', '?proposal=original'), '/admin/finance?proposal=original&section=issuer')
  assert.equal(financeHelpPage('/admin/finance'), 'bankConnections')
  assert.equal(isPrivateFinanceSiteAgentRoute('/admin/finance'), true)
  assert.equal(isPrivateFinanceSiteAgentRoute('/admin/finance/'), true)
  assert.equal(isPrivateFinanceSiteAgentRoute('/finance/live/cash/accounts'), true)
  assert.equal(isPrivateFinanceSiteAgentRoute('/finance/receipts'), false)
  assert.equal(isPrivateFinanceSiteAgentRoute('/admin/finance-other'), false)
})
