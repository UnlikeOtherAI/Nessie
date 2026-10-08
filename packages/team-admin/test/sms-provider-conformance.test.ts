import assert from 'node:assert/strict'
import test from 'node:test'
import { smsCustomerQuotes } from '../src/sms-provider-pricing.js'
import type { SmsFinalQuote, SmsQuoteAuthority } from '../src/sms-provider-pricing.js'
import { smsAcquireNumber } from '../src/sms-provider-numbers.js'
import { smsReadBundle, smsRegulations } from '../src/sms-provider-regulatory.js'
import { SmsProviderError } from '../src/sms-provider-request.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'

const organizationId = '12345678-1234-4234-8234-123456789abc'
const accountSid = 'AC' + 'a'.repeat(32)
const bundleSid = 'BU' + 'b'.repeat(32)
const provider = (respond: (url: string) => unknown): SmsProviderContext => ({
  config: { accountSid, apiKeySid: 'SK' + 'c'.repeat(32), apiKeySecret: 'fixture-only',
    webhookAuthToken: 'fixture-only' },
  fetchImpl: async (url) => new Response(JSON.stringify(respond(String(url)))),
})
const pricing = () => provider((url) => url.includes('/PhoneNumbers/')
  ? { iso_country: 'CZ', price_unit: 'USD', phone_number_prices: [
    { number_type: 'mobile', current_price: '1.123456789123456789' },
  ] }
  : { iso_country: 'CZ', price_unit: 'USD', inbound_sms_prices: [], outbound_sms_prices: [
    { carrier: 'Carrier A', mcc: '230', mnc: '01', prices: [
      { number_type: 'mobile', current_price: '0.0000123456789123456789' },
    ] },
  ] })
const finalQuote = (): SmsFinalQuote => ({
  id: 'opaque-quote', organizationId, country: 'CZ', numberType: 'mobile', direction: 'outbound',
  carrier: 'Carrier A', mcc: '230', mnc: '01', amount: '0.0000987654321', currency: 'EUR',
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
})
const authority = (quote: SmsFinalQuote): SmsQuoteAuthority => ({
  quote: async () => [quote], verify: async () => quote,
})

test('only authoritative final prices cross the quotation boundary without losing tiny amounts', async () => {
  const expected = finalQuote()
  let receivedCosts = false
  const quotes = await smsCustomerQuotes({ organizationId, country: 'CZ', provider: pricing(), authority: {
    ...authority(expected),
    quote: async (input) => {
      receivedCosts = true
      assert.equal(input.organizationId, organizationId)
      assert.equal(input.costs[0]?.amount, '1.123456789123456789')
      assert.equal(input.costs[1]?.amount, '0.0000123456789123456789')
      assert.equal(input.costs[1]?.currency, 'USD')
      return [expected]
    },
  } })
  assert.equal(receivedCosts, true)
  assert.deepEqual(quotes, [expected])
  assert.equal(JSON.stringify(quotes).includes('1.123456789123456789'), false)
})

test('quotation rejects expired or cross-tenant, country, direction and carrier responses', async () => {
  const invalid: Partial<SmsFinalQuote>[] = [
    { organizationId: '87654321-4321-4321-8321-abcdef123456' }, { country: 'GB' },
    { expiresAt: '2000-01-01T00:00:00.000Z' }, { direction: 'inbound' },
    { carrier: 'Carrier B' }, { mcc: '234' }, { mnc: '02' },
  ]
  for (const changed of invalid) {
    await assert.rejects(smsCustomerQuotes({ organizationId, country: 'CZ', provider: pricing(),
      authority: authority({ ...finalQuote(), ...changed }) }), { code: 'QUOTE_SCOPE_INVALID' })
  }
})

test('unexpected private pricing fields cannot be forwarded in a customer quote', async () => {
  const withPrivateCost = { ...finalQuote(), providerCost: '0.0000123456789123456789' }
  await assert.rejects(smsCustomerQuotes({ organizationId, country: 'CZ', provider: pricing(),
    authority: authority(withPrivateCost) }))
})

test('regulatory metadata must match the requested country and complete its response', async () => {
  const regulation = { sid: 'RN' + 'd'.repeat(32), iso_country: 'GB', number_type: 'mobile',
    end_user_type: 'business', requirements: {} }
  await assert.rejects(smsRegulations(provider(() => ({ results: [regulation],
    meta: { next_page_url: null } })), 'CZ'), { code: 'REGULATION_COUNTRY_MISMATCH' })
  await assert.rejects(smsRegulations(provider(() => ({ results: [],
    meta: { next_page_url: 'https://numbers.twilio.com/next' } })), 'CZ'), { code: 'REGULATIONS_INCOMPLETE' })
})

test('approval reads reject a different bundle and malformed expiry instead of granting eligibility', async () => {
  const bundle = { sid: bundleSid, account_sid: accountSid, regulation_sid: 'RN' + 'd'.repeat(32),
    status: 'twilio-approved', valid_until: null }
  await assert.rejects(smsReadBundle(provider(() => ({ ...bundle, sid: 'BU' + 'e'.repeat(32) })), bundleSid))
  await assert.rejects(smsReadBundle(provider(() => ({ ...bundle, valid_until: 'not-a-date' })), bundleSid))
  assert.deepEqual(await smsReadBundle(provider(() => bundle), bundleSid), bundle)
})

test('an accepted purchase with malformed or mismatched identity remains uncertain', async () => {
  const receipt = { sid: 'PN' + 'f'.repeat(32), account_sid: accountSid, phone_number: '+420730000789' }
  for (const response of [{}, { ...receipt, account_sid: 'AC' + '0'.repeat(32) },
    { ...receipt, phone_number: '+420730000788' }]) {
    await assert.rejects(smsAcquireNumber(provider(() => response), { number: receipt.phone_number,
      operationId: 'fixture-operation', bundleSid, inboundUrl: 'https://example.test/inbound' }),
    (error: unknown) => error instanceof SmsProviderError && error.uncertain)
  }
})
