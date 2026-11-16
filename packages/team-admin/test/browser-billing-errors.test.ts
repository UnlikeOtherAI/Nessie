import assert from 'node:assert/strict'
import test from 'node:test'
import { CloudBrowserError } from '@nessie/browser-cloud'
import { withBrowserBillingErrors } from '../src/uoa-billing/browser-errors.js'
import { UoaBillingError, uoaBillingRefusal } from '../src/uoa-billing/errors.js'
import { createUoaCloudBrowserBilling } from '../src/uoa-billing/browser.js'

test('browser refusals preserve the distinction between funds, budgets, operator setup and outages', async () => {
  const cases = [
    [402, 'BILLING_BROWSER_INSUFFICIENT_CREDITS', 'INSUFFICIENT_CREDITS'],
    [402, 'BUDGET_CREDITS_EXHAUSTED', 'BUDGET_EXCEEDED'],
    [402, 'NESSIE_BILLING_SETUP_REQUIRED', 'BILLING_PAYMENT_REQUIRED'],
    [402, 'BILLING_SEAT_PAYMENT_REQUIRED', 'BILLING_PAYMENT_REQUIRED'],
    [503, 'BILLING_PAYMENT_METHOD_BINDING_UNPROVEN', 'BILLING_UNAVAILABLE'],
    [503, 'NESSIE_BILLING_SETUP_REQUIRED', 'BILLING_UNAVAILABLE'],
    [503, 'BILLING_SEAT_PAYMENT_REQUIRED', 'BILLING_UNAVAILABLE'],
    [503, 'BILLING_BROWSER_TARIFF_UNAVAILABLE', 'BILLING_SETUP_REQUIRED'],
    [403, 'BILLING_BROWSER_LIVE_CREDITS_REQUIRED', 'BILLING_SETUP_REQUIRED'],
    [403, 'BILLING_APP_KEY_PURPOSE_MISMATCH', 'BILLING_SETUP_REQUIRED'],
    [403, 'BILLING_APP_CREDENTIAL_REVOKED', 'BILLING_SETUP_REQUIRED'],
    [401, 'UNAUTHORIZED', 'BILLING_SETUP_REQUIRED'],
    [401, 'BILLING_ACTOR_EXPIRED', 'BILLING_ACCESS_REQUIRED'],
    [403, 'BILLING_TEAM_ACCESS_REQUIRED', 'BILLING_ACCESS_REQUIRED'],
    [403, 'BUDGET_EVIDENCE_INCOMPLETE', 'BILLING_UNAVAILABLE'],
    [502, 'INTERNAL', 'BILLING_UNAVAILABLE'],
    [500, 'BILLING_BROWSER_INSUFFICIENT_CREDITS', 'BILLING_UNAVAILABLE'],
    [402, 'UNKNOWN_REFUSAL', 'BILLING_UNAVAILABLE'],
  ] as const
  for (const [status, code, expected] of cases) {
    const response = new Response(JSON.stringify({ code, message: 'Private upstream diagnostic' }), { status })
    const upstream = await uoaBillingRefusal(response, '/billing/v1/browser/reservations')
    await assert.rejects(withBrowserBillingErrors(async () => { throw upstream }), (error: unknown) => {
      assert.ok(error instanceof CloudBrowserError)
      assert.equal(error.code, `CLOUD_BROWSER_${expected}`, `${status} ${code}`)
      assert.doesNotMatch(error.message, /Private upstream/)
      if (expected === 'BILLING_PAYMENT_REQUIRED') assert.equal(error.status, 402)
      return true
    })
  }
})

test('missing runtime configuration and network failure never ask a customer to top up', async () => {
  const billing = createUoaCloudBrowserBilling({} as Parameters<typeof createUoaCloudBrowserBilling>[0], { env: {} })
  await assert.rejects(billing.claim('00000000-0000-4000-8000-000000000001'),
    (error: unknown) => error instanceof CloudBrowserError && error.code === 'CLOUD_BROWSER_BILLING_SETUP_REQUIRED')
  for (const error of [new Error('Connection timed out'),
    new UoaBillingError('UOA_BILLING_RESPONSE_INVALID', 'Malformed response', 502)]) {
    await assert.rejects(withBrowserBillingErrors(async () => { throw error }),
      (result: unknown) => result instanceof CloudBrowserError && result.code === 'CLOUD_BROWSER_BILLING_UNAVAILABLE')
  }
})
