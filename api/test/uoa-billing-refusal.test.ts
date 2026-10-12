import assert from 'node:assert/strict'
import test from 'node:test'
import { BILLING_SMS_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { uoaBillingRefusal } from '../src/services/uoa-billing-errors.js'

const respond = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body),
  { status, headers: { 'content-type': 'application/json' } })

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
