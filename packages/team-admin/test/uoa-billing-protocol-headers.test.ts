import assert from 'node:assert/strict'
import test from 'node:test'
import { billingProtocolHeaders } from '../src/uoa-billing/protocol-headers.js'

test('display reads negotiate mode bindings without changing existing credit, locale or region contracts', () => {
  for (const path of ['/billing/v1/credits', '/billing/v1/recurring-addons',
    '/billing/v1/customer-statement', '/billing/v2/customer-statement', '/billing/v1/organisation/overview']) {
    const headers = billingProtocolHeaders(path, 'cs')
    assert.equal(headers['x-uoa-billing-mode-protocol'], '1.0.0', path)
    assert.equal(headers['x-uoa-billing-locale'], 'cs')
    assert.equal(headers['x-uoa-billing-presentation'], '1.5.0')
  }
  assert.equal(billingProtocolHeaders('/billing/v1/credits')['x-uoa-billing-credits-protocol'], '2.3.0')
  assert.equal(billingProtocolHeaders('/billing/v1/organisation-billing/region')['x-uoa-billing-region-protocol'], '1.1.0')
  for (const path of ['/billing/v1/credits/top-up-checkout', '/billing/v1/stripe/checkout-session',
    '/billing/v1/credits/auto-top-up/setup', '/billing/v1/cancellation/confirm']) {
    assert.equal(billingProtocolHeaders(path)['x-uoa-billing-mode-protocol'], undefined, path)
  }
})
