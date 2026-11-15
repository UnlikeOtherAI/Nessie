import assert from 'node:assert/strict'
import test from 'node:test'
import { browserBillingRecovery } from '../src/components/features/browser-cloud/browser-billing-recovery.js'

const t = (key: string) => key
test('card setup and seat payment recovery opens Billing without suggesting a top-up or retry', () => {
  const payment = browserBillingRecovery('CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED', t)
  assert.ok(payment)
  assert.deepEqual(payment, { message: 'resume.billingPaymentRequired', action: 'resume.openBilling', href: '/admin/billing' })
  assert.notEqual(payment.message, 'resume.insufficientCredits')
  assert.notEqual(payment.action, 'resume.tryAgain')
  assert.deepEqual(browserBillingRecovery('BILLING_ACCESS_REQUIRED', t, 402), payment)
  assert.equal(browserBillingRecovery('BILLING_ACCESS_REQUIRED', t, 503), null)
})

test('credit shortages and budget limits open Billing with distinct explanations', () => {
  const funding = browserBillingRecovery('CLOUD_BROWSER_INSUFFICIENT_CREDITS', t)
  const budget = browserBillingRecovery('CLOUD_BROWSER_BUDGET_EXCEEDED', t)
  assert.equal(funding?.href, '/admin/billing')
  assert.equal(budget?.href, '/admin/billing')
  assert.notEqual(funding?.message, budget?.message)
})
test('operator setup, access refusal and temporary outages never offer a top-up link', () => {
  for (const code of ['BILLING_SETUP_REQUIRED', 'BILLING_ACCESS_REQUIRED', 'BILLING_UNAVAILABLE']) {
    const result = browserBillingRecovery(`CLOUD_BROWSER_${code}`, t)
    assert.ok(result)
    assert.equal(result.href, undefined)
    assert.notEqual(result.message, 'resume.insufficientCredits')
    assert.notEqual(result.action, 'resume.openBilling')
  }
  assert.equal(browserBillingRecovery('CLOUD_BROWSER_BILLING_UNAVAILABLE', t)?.action, 'resume.tryAgain')
  assert.equal(browserBillingRecovery('CLOUD_BROWSER_BILLING_SETUP_REQUIRED', t)?.action, undefined)
  assert.deepEqual(browserBillingRecovery('BILLING_ACCESS_UNAVAILABLE', t, 503),
    browserBillingRecovery('CLOUD_BROWSER_BILLING_UNAVAILABLE', t))
  assert.equal(browserBillingRecovery('BILLING_ACCESS_UNAVAILABLE', t, 402), null)
})
