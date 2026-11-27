import assert from 'node:assert/strict'
import test from 'node:test'
import { bankSum } from '../src/facades/finance-cash/bank-model'

test('a combined bank match totals saved amounts exactly in each currency precision', () => {
  assert.equal(bankSum('GBP', ['-100.00', '-2.00']), '-102.00')
  assert.equal(bankSum('GBP', ['0.10', '0.20', '-0.31']), '-0.01')
  assert.equal(bankSum('GBP', []), '0.00')
  assert.equal(bankSum('JPY', ['19000', '-1']), '18999')
  assert.equal(bankSum('KWD', ['999999999999999999.999', '-0.001', '0.002']), '1000000000000000000.000')
})
