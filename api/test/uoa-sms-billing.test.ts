import assert from 'node:assert/strict'
import test from 'node:test'
import { BILLING_SMS_PATHS, type BillingSmsFinalQuoteV1 } from '@unlikeotherai/billing-statement-protocol'
import { createUoaSmsBilling } from '../src/services/uoa-sms-billing.js'
import { UoaBillingError, type UoaBillingClient } from '../src/services/uoa-billing-client.js'

const localOrg = '12345678-1234-4234-8234-123456789abc'
const finalQuote = (direction: 'monthly' | 'inbound' | 'outbound' = 'monthly'): BillingSmsFinalQuoteV1 => ({
  id: 'quote-1', amount: '0.0000987654321', currency: 'USD',
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  rate_basis: direction === 'monthly' ? 'monthly_mobile'
    : direction === 'inbound' ? 'inbound_mobile' : 'maximum_mobile_carrier',
  scope: { organisation_id: 'uoa-org', country: 'GB', number_type: 'mobile', direction,
    destination: null, carrier: null, mcc: null, mnc: null },
})
const setup = (respond: (path: string, body: Readonly<Record<string, unknown>>) => unknown) => {
  const calls: { path: string; body: Readonly<Record<string, unknown>> }[] = []
  const client = {
    subject: { organizationId: 'uoa-org', teamId: 'uoa-team', userId: 'uoa-person', tokenVersion: 4 },
    post: async (path, body) => { calls.push({ path, body }); return respond(path, body) },
  } as Pick<UoaBillingClient, 'subject' | 'post'> as UoaBillingClient
  return { billing: createUoaSmsBilling(client, localOrg), calls }
}

test('quotation relays identity and scope only; exact final decimals survive the projection', async () => {
  const { billing, calls } = setup((_path, body) => finalQuote(body.direction as 'monthly' | 'inbound'))
  const quotes = await billing.authority.quote({ organizationId: localOrg, country: 'GB' })
  assert.deepEqual(quotes.map((quote) => quote.direction), ['monthly', 'inbound'])
  assert.equal(quotes[0]?.amount, '0.0000987654321')
  assert.equal(quotes[0]?.organizationId, localOrg)
  assert.deepEqual(calls[0], { path: BILLING_SMS_PATHS.quote, body: {
    product: 'nessie', organisation_id: 'uoa-org', team_id: 'uoa-team', user_id: 'uoa-person',
    country: 'GB', direction: 'monthly', destination: null, number_type: 'mobile',
    carrier: null, mcc: null, mnc: null,
  } })
})

test('quote validation rejects private fields, foreign scopes, incorrect basis and stale prices', async () => {
  const base = finalQuote()
  for (const value of [
    { ...base, provider_cost: '0.01' }, { ...base, rate_basis: 'inbound_mobile' },
    { ...base, expires_at: '2000-01-01T00:00:00.000Z' },
    ...[{ organisation_id: 'another-org' }, { country: 'CZ' }, { direction: 'outbound' },
      { carrier: 'cheap-carrier' }, { destination: '+447700900123' }]
      .map((scope) => ({ ...base, scope: { ...base.scope, ...scope } })),
  ]) {
    await assert.rejects(setup(() => value).billing.quote('GB', 'monthly'),
      { code: 'UOA_BILLING_RESPONSE_INVALID' })
  }
})

test('monthly verification checks the quote identity and inventory cannot authorize outbound sends', async () => {
  const { billing, calls } = setup(() => finalQuote())
  await assert.rejects(billing.authority.verify({ organizationId: localOrg, country: 'GB',
    direction: 'monthly', quoteId: 'different-quote' }), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  await assert.rejects(billing.authority.verify({ organizationId: localOrg, country: 'GB',
    direction: 'outbound', quoteId: 'quote-1' }), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  assert.equal(calls.length, 1)
})

const number = () => ({ resource_id: 'resource-1', organisation_id: 'uoa-org',
  phone_number: '+447700900123', state: 'paid', quote: finalQuote(),
  acquisition_authorized: true, checkout_url: null, disabled_reason: null })

test('exact paid number terms remain valid after display expiry, without rating locally', async () => {
  const value = number()
  value.quote.expires_at = '2000-01-01T00:00:00.000Z'
  const { billing } = setup(() => value)
  const result = await billing.beginNumber('resource-1', 'quote-1', '+447700900123')
  assert.equal(result.resource_id, value.resource_id)
  assert.equal(result.paymentQuote.id, value.quote.id)
  assert.equal(result.paymentQuote.expiresAt, value.quote.expires_at)
})

test('number payment rejects another number, resource, organisation or unauthorized state', async () => {
  for (const mutation of [
    { resource_id: 'other-resource' }, { organisation_id: 'other-org' },
    { phone_number: '+447700900124' }, { state: 'payment_pending' },
    { quote: { ...finalQuote(), scope: { ...finalQuote().scope, organisation_id: 'other-org' } } },
    { private_tariff: 'internal' },
    { quote: { ...finalQuote(), id: 'other-quote' } },
  ]) {
    const { billing } = setup(() => ({ ...number(), ...mutation }))
    await assert.rejects(billing.beginNumber('resource-1', 'quote-1', '+447700900123'),
      { code: 'UOA_BILLING_RESPONSE_INVALID' })
  }
})

test('phone number checkout destinations cannot redirect a payer to another authority', async () => {
  for (const checkout_url of ['http://checkout.stripe.com/pay', 'https://evil.example/pay',
    'https://checkout.stripe.com@evil.example/pay', 'https://checkout.stripe.com:444/pay']) {
    const { billing } = setup(() => ({ ...number(), state: 'payment_required',
      acquisition_authorized: false, checkout_url }))
    await assert.rejects(billing.beginNumber('resource-1', 'quote-1', '+447700900123'),
      { code: 'UOA_BILLING_RESPONSE_INVALID' })
  }
  const checkout_url = 'https://checkout.stripe.com/c/pay#fidkd-provider-authored'
  const { billing } = setup(() => ({ ...number(), state: 'payment_required', acquisition_authorized: false,
    checkout_url }))
  assert.equal((await billing.beginNumber('resource-1', 'quote-1', '+447700900123')).checkout_url, checkout_url)
})

test('a quote in the organisation\'s region currency keeps it; a currency outside the protocol is refused', async () => {
  for (const currency of ['GBP', 'EUR', 'USD']) {
    const { billing } = setup((_path, body) => ({ ...finalQuote(body.direction as 'monthly' | 'inbound'), currency }))
    const quotes = await billing.authority.quote({ organizationId: localOrg, country: 'GB' })
    assert.equal(quotes[0]?.currency, currency)
    assert.equal(quotes[0]?.amount, '0.0000987654321')
  }
  await assert.rejects(setup(() => ({ ...finalQuote(), currency: 'JPY' })).billing.quote('GB', 'monthly'),
    { code: 'UOA_BILLING_RESPONSE_INVALID' })
})

test('national sender requests its outbound basis for a foreign recipient and rejects a mobile quote', async () => {
  const binding = { dispatchId: localOrg, fingerprint: 'a'.repeat(64), resourceId: 'number', allocationId: 'allocation',
    accountSid: 'AC' + '1'.repeat(32), from: '+420910000123', to: '+447700900123', teamId: localOrg,
    maxSegments: 1, numberType: 'national' as const, grantId: null, delegateId: null }
  const base = finalQuote('outbound')
  for (const valid of [true, false]) {
    const { billing, calls } = setup((path, body) => {
      if (path === BILLING_SMS_PATHS.reserve) return { dispatch_id: binding.dispatchId, reservation_id: 'res',
        state: 'reserved', dispatch_token: null, reserved_credits: '1', consumed_credits: null, message_sid: null }
      assert.equal(body.country, 'GB')
      assert.equal(body.number_type, 'national')
      return { ...base, rate_basis: valid ? 'maximum_number_carrier' : 'maximum_mobile_carrier',
        scope: { ...base.scope, number_type: valid ? 'national' : 'mobile', destination: binding.to } }
    })
    if (valid) await billing.reserve(binding, 'GB')
    else await assert.rejects(billing.reserve(binding, 'GB'), { code: 'UOA_BILLING_RESPONSE_INVALID' })
    assert.equal(calls.length, valid ? 2 : 1)
  }
})

test('a voice-only local rental remains quotable when UOA has no per-message policy', async () => {
  const { billing } = setup((_path, body) => {
    assert.equal(body.number_type, 'local')
    if (body.direction === 'inbound') throw new UoaBillingError('BILLING_SMS_ROUTE_BOUND_REQUIRED', 'No SMS tariff', 503)
    return { ...finalQuote(), rate_basis: 'monthly_number', scope: { ...finalQuote().scope, number_type: 'local' } }
  })
  const result = await billing.authority.quote({ organizationId: localOrg, country: 'GB', numberType: 'local' })
  assert.deepEqual(result.map(row => [row.direction, row.numberType, row.amount]), [['monthly', 'local', '0.0000987654321']])
})
