import assert from 'node:assert/strict'
import test from 'node:test'
import { bankProposalModel, bankSum } from '../src/facades/finance-cash/bank-model'

test('a combined bank match totals saved amounts exactly in each currency precision', () => {
  assert.equal(bankSum('GBP', ['-100.00', '-2.00']), '-102.00')
  assert.equal(bankSum('GBP', ['0.10', '0.20', '-0.31']), '-0.01')
  assert.equal(bankSum('GBP', []), '0.00')
  assert.equal(bankSum('JPY', ['19000', '-1']), '18999')
  assert.equal(bankSum('KWD', ['999999999999999999.999', '-0.001', '0.002']), '1000000000000000000.000')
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
