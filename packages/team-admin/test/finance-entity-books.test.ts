import assert from 'node:assert/strict'
import test from 'node:test'

import { financeReceiptPath } from '../src/finance-entity-books.js'

test('a receipt link opens the receipt page and names the business that holds it', () => {
  assert.equal(
    financeReceiptPath('receipt-1', '0b0f6c9e-7a51-4f0e-9d2b-6f2f6f3f9a10'),
    '/finance/live/cash/receipts/receipt-1?entityId=0b0f6c9e-7a51-4f0e-9d2b-6f2f6f3f9a10',
  )
})

test('a team that keeps no named businesses gets a link without one', () => {
  assert.equal(financeReceiptPath('receipt 1', null), '/finance/live/cash/receipts/receipt%201')
})
