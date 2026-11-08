import assert from 'node:assert/strict'
import test from 'node:test'
import { BILLING_SMS_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { uoaBillingRefusal } from '../src/services/uoa-billing-errors.js'

const respond = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body),
  { status, headers: { 'content-type': 'application/json' } })

test('incomplete add-on history is a list-only reconciliation hold, never a stale money action or reauthentication', async () => {
  const code = 'BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED'
  const error = await uoaBillingRefusal(respond(409, { code, message: 'private provider detail' }),
    '/billing/v1/invoices/list')
  assert.equal(error.code, code)
  assert.equal(error.statusCode, 409)
  assert.doesNotMatch(error.message, /private|refresh billing|renew/iu)
  for (const [status, path] of [[500, '/billing/v1/invoices/list'], [409, '/billing/v1/invoices/detail'],
    [409, '/billing/v1/credits/top-up-checkout']] as const) {
    assert.equal((await uoaBillingRefusal(respond(status, { code }), path)).code, 'UOA_BILLING_UPSTREAM_REJECTED')
  }
})

test('an unreadable refusal body cannot turn the billing error relay into an unhandled exception', async () => {
  for (const status of [302, 403, 503]) {
    const response = respond(status, { code: 'PRIVATE_SOURCE_DETAIL' })
    await response.body?.cancel()
    const error = await uoaBillingRefusal(response, '/billing/v1/organisation/overview')
    assert.equal(error.statusCode, status === 302 ? 502 : status)
    assert.deepEqual(error.upstream, { statusCode: status, code: undefined })
  }
})

test('upstream failures retain bounded diagnostic codes without exposing response bodies', async () => {
  const error = await uoaBillingRefusal(respond(502, {
    code: 'LEDGER_METERING_PORTFOLIO_RESPONSE_INVALID', message: 'private response details',
  }), '/billing/v2/customer-statement')
  assert.equal(error.statusCode, 502)
  assert.deepEqual(error.upstream, {
    statusCode: 502, code: 'LEDGER_METERING_PORTFOLIO_RESPONSE_INVALID',
  })
  assert.doesNotMatch(error.message, /private|LEDGER/)
  for (const code of ['private@example.invalid', 'line\nbreak', 'A'.repeat(129)]) {
    const untrusted = await uoaBillingRefusal(respond(500, { code }), '/billing/v2/customer-statement')
    assert.deepEqual(untrusted.upstream, { statusCode: 500, code: undefined })
  }
})

test('mode-context refusals retain their exact status without becoming authentication failures', async () => {
  for (const [status, code] of [[409, 'BILLING_CONTEXT_REQUIRED'], [409, 'BILLING_CONTEXT_STALE'],
    [400, 'BILLING_CONTEXT_INVALID']] as const) {
    const error = await uoaBillingRefusal(respond(status, { code, error: 'Request failed' }),
      '/billing/v1/credits/top-up-checkout')
    assert.equal(error.code, code)
    assert.equal(error.statusCode, status)
    assert.doesNotMatch(error.message, /renew|sign out/i)
    const wrongStatus = await uoaBillingRefusal(respond(500, { code }), '/billing/v1/credits/top-up-checkout')
    assert.equal(wrongStatus.code, 'UOA_BILLING_UPSTREAM_REJECTED')
  }
})

test('an SMS billing refusal is relayed by its own code and status', async () => {
  const error = await uoaBillingRefusal(respond(409, { error: 'Request failed',
    code: 'BILLING_SMS_MOBILE_NUMBER_UNAVAILABLE' }), BILLING_SMS_PATHS.numberBegin)
  assert.equal(error.code, 'BILLING_SMS_MOBILE_NUMBER_UNAVAILABLE')
  assert.equal(error.statusCode, 409)
})

test('anything else stays a generic rejection, and session and permission keep their codes', async () => {
  for (const [status, body, path] of [
    [409, { code: 'BILLING_SMS_MOBILE_NUMBER_UNAVAILABLE' }, '/billing/v1/statement'],
    [409, { code: 'INTERNAL_DETAIL' }, BILLING_SMS_PATHS.numberBegin],
    [409, { code: 'BILLING_SMS_lower' }, BILLING_SMS_PATHS.numberBegin],
    [409, 'not json', BILLING_SMS_PATHS.numberBegin],
    [500, { code: 'BILLING_SMS_MOBILE_NUMBER_UNAVAILABLE' }, BILLING_SMS_PATHS.numberBegin],
  ] as const) {
    const error = await uoaBillingRefusal(respond(status, body), path)
    assert.equal(error.code, 'UOA_BILLING_UPSTREAM_REJECTED', `${status} ${JSON.stringify(body)} ${path}`)
    assert.equal(error.statusCode, status === 500 ? 502 : status)
  }
  assert.equal((await uoaBillingRefusal(respond(403, { code: 'BILLING_SMS_X' }), BILLING_SMS_PATHS.numberBegin)).code,
    'UOA_BILLING_FORBIDDEN')
  assert.equal((await uoaBillingRefusal(respond(401, {}), BILLING_SMS_PATHS.numberBegin)).code,
    'UOA_BILLING_REAUTH_REQUIRED')
})

test('UOA telephone challenge rate limits retain HTTP 429 without relaying untrusted details', async () => {
  const error = await uoaBillingRefusal(respond(429, { code: 'INTERNAL_RATE_BUCKET' }),
    '/apps/v1/nessie/phone-profile/start')
  assert.equal(error.statusCode, 429)
  assert.equal(error.code, 'UOA_BILLING_UPSTREAM_REJECTED')
  assert.doesNotMatch(error.message, /INTERNAL_RATE_BUCKET/)
})

test('a prepaid refusal must be exactly UOA\'s own', async () => {
  const exact = { code: 'BILLING_SMS_INSUFFICIENT_CREDITS', reason: 'insufficient_prepaid_credits', can_dispatch: false }
  assert.equal((await uoaBillingRefusal(respond(402, exact), BILLING_SMS_PATHS.reserve)).code,
    'BILLING_SMS_INSUFFICIENT_CREDITS')
  assert.equal((await uoaBillingRefusal(respond(402, { ...exact, extra: 1 }), BILLING_SMS_PATHS.reserve)).code,
    'UOA_BILLING_RESPONSE_INVALID')
})

test('a missing billing region is relayed from SMS and region routes; only the region route relays its 403', async () => {
  const required = await uoaBillingRefusal(respond(409, { code: 'BILLING_REGION_REQUIRED' }), BILLING_SMS_PATHS.quote)
  assert.equal(required.code, 'BILLING_REGION_REQUIRED')
  assert.equal(required.statusCode, 409)
  const manager = await uoaBillingRefusal(respond(403, { code: 'BILLING_ORG_MANAGER_REQUIRED' }),
    '/billing/v1/organisation-billing/region')
  assert.equal(manager.code, 'BILLING_ORG_MANAGER_REQUIRED')
  assert.equal((await uoaBillingRefusal(respond(403, { code: 'BILLING_ORG_MANAGER_REQUIRED' }),
    BILLING_SMS_PATHS.quote)).code, 'UOA_BILLING_FORBIDDEN')
})

test('a region-currency top-up with no readable exchange rate is relayed as such, from the checkout only', async () => {
  const unavailable = { error: 'Request failed', code: 'BILLING_CREDIT_FX_RATE_UNAVAILABLE' }
  const error = await uoaBillingRefusal(respond(503, unavailable), '/billing/v1/credits/top-up-checkout')
  assert.equal(error.code, 'BILLING_CREDIT_FX_RATE_UNAVAILABLE')
  assert.equal(error.statusCode, 503)
  assert.equal((await uoaBillingRefusal(respond(503, unavailable), '/billing/v1/credits')).code,
    'UOA_BILLING_UPSTREAM_REJECTED')
  assert.equal((await uoaBillingRefusal(respond(409, unavailable), '/billing/v1/credits/top-up-checkout')).code,
    'UOA_BILLING_UPSTREAM_REJECTED')
})
