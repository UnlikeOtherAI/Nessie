import assert from 'node:assert/strict'
import test from 'node:test'

import { billingApiUrl, selectedBillingLocale } from '../src/facades/billing/presentation.js'

test('the selected supported language is forwarded without region guessing', () => {
  assert.equal(selectedBillingLocale('cs'), 'cs')
  assert.equal(selectedBillingLocale('en-GB'), 'en-GB')
  assert.equal(selectedBillingLocale('de'), 'de')
  assert.equal(selectedBillingLocale('cs-CZ'), 'en-GB')
})

test('billing URLs preserve an existing query and append a single selected locale', () => {
  assert.equal(billingApiUrl('/api/v1/billing-platform/billing/credits', 'cs'), '/api/v1/billing-platform/billing/credits?locale=cs')
  assert.equal(
    billingApiUrl('/api/v1/billing-platform/billing/credits/purchase-status?purchase_id=p%2F1', 'en-GB'),
    '/api/v1/billing-platform/billing/credits/purchase-status?purchase_id=p%2F1&locale=en-GB',
  )
})
