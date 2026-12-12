import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { smsMonthlyCost, smsMessageCosts, smsCustomerQuotes } from '../src/sms-provider-pricing.js'
import { smsFindAvailableNumber, smsMobileCountries, smsMobileInventory,
  smsReadOwnedNumber } from '../src/sms-provider-numbers.js'
import { smsAcquireNumber } from '../src/sms-provider-numbers.js'
import { SmsProviderError, smsProviderRequest } from '../src/sms-provider-request.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'
import { verifySmsWebhook, SmsInboundWebhook } from '../src/sms-provider-webhook.js'
import { smsReadInboundCreation } from '../src/sms-provider-messaging.js'

const context = (body: unknown, status = 200): SmsProviderContext => ({
  config: { accountSid: 'AC' + 'a'.repeat(32), apiKeySid: 'SK' + 'b'.repeat(32),
    apiKeySecret: 'test-only-key', webhookAuthToken: 'test-only-token' },
  fetchImpl: async () => new Response(JSON.stringify(body), { status }),
})

test('country discovery accepts the live unpaginated response and preserves IE1 mobile filtering', async () => {
  const countries = [
    { country_code: 'GB', country: 'United Kingdom', subresource_uris: { mobile: '/GB/Mobile.json' } },
    { country_code: 'CZ', country: 'Czech Republic', subresource_uris: { mobile: '/CZ/Mobile.json' } },
    { country_code: 'US', country: 'United States', subresource_uris: { mobile: '/US/Mobile.json' } },
    { country_code: 'FR', country: 'France', subresource_uris: { local: '/FR/Local.json' } },
  ]
  for (const pagination of [{}, { next_page_uri: null }]) {
    const provider = context({ countries, uri: '/2010-04-01/Accounts/test/AvailablePhoneNumbers.json', ...pagination })
    provider.config.region = 'ie1'
    provider.config.us1 = { apiKeySid: 'SK' + 'c'.repeat(32), apiKeySecret: 'test-us1-key',
      webhookAuthToken: 'test-us1-token' }
    const original = provider.fetchImpl
    provider.fetchImpl = async (url, init) => {
      assert.equal(new URL(String(url)).hostname, 'api.twilio.com')
      assert.match(String(url), /\/AvailablePhoneNumbers.json\?PageSize=1000$/)
      assert.equal(new Headers(init?.headers).get('Authorization'),
        'Basic ' + Buffer.from(`${provider.config.us1!.apiKeySid}:test-us1-key`).toString('base64'))
      return original(url, init)
    }
    assert.deepEqual(await smsMobileCountries(provider), [
      { country: 'GB', name: 'United Kingdom' }, { country: 'CZ', name: 'Czech Republic' },
    ])
  }
})

test('country discovery still refuses an incomplete or malformed provider list', async () => {
  await assert.rejects(smsMobileCountries(context({ countries: [], next_page_uri: '/next-page' })),
    { code: 'COUNTRIES_INCOMPLETE' })
  await assert.rejects(smsMobileCountries(context({ countries: [], next_page_uri: 1 })))
  await assert.rejects(smsMobileCountries(context({ uri: '/AvailablePhoneNumbers.json' })))
})

test('monthly pricing preserves decimal precision and selects current mobile account price', async () => {
  const cost = await smsMonthlyCost(context({ iso_country: 'GB', price_unit: 'USD', phone_number_prices: [
    { number_type: 'local', current_price: '0.01' },
    { number_type: 'mobile', current_price: '2.123456789123456789', base_price: '9.99' },
  ] }), 'GB')
  assert.equal(cost.amount, '2.123456789123456789')
  assert.equal(cost.currency, 'USD')
})

test('null, absent, mismatched country and duplicate mobile prices refuse a quote', async () => {
  for (const body of [
    { iso_country: null, price_unit: null, phone_number_prices: null },
    { iso_country: 'GB', price_unit: 'EUR', phone_number_prices: [{ number_type: 'local', current_price: '1' }] },
    { iso_country: 'GB', price_unit: 'EUR', phone_number_prices: [{ number_type: 'mobile', current_price: null }] },
    { iso_country: 'CZ', price_unit: 'EUR', phone_number_prices: [{ number_type: 'mobile', current_price: '1' }] },
    { iso_country: 'GB', price_unit: 'EUR', phone_number_prices: [
      { number_type: 'mobile', current_price: '1' }, { number_type: 'mobile', current_price: '2' },
    ] },
  ]) await assert.rejects(smsMonthlyCost(context(body), 'GB'), { code: 'QUOTE_UNAVAILABLE' })
})

test('message costs retain destination, carrier and type; missing rate is never zero', async () => {
  const result = await smsMessageCosts(context({ iso_country: 'CZ', price_unit: 'EUR',
    inbound_sms_prices: [{ number_type: 'mobile', current_price: '0.003' }], outbound_sms_prices: [
      { carrier: 'A', mcc: '230', mnc: '01', prices: [{ number_type: 'mobile', current_price: '0.04' }] },
      { carrier: 'B', mcc: '230', mnc: '02', prices: [{ number_type: 'mobile', current_price: null }] },
    ] }), 'CZ')
  assert.equal(result.length, 2)
  assert.equal(result[0]?.carrier, 'A')
  assert.equal(result[0]?.amount, '0.04')
  assert.equal(result[1]?.direction, 'inbound')
})

test('customer quotation fails closed without UOA; no provider call or cost response', async () => {
  const provider = context(null)
  provider.fetchImpl = async () => { throw new Error('must not fetch') }
  await assert.rejects(smsCustomerQuotes({ organizationId: 'org', country: 'GB', provider, authority: null }),
    { code: 'QUOTE_AUTHORITY_UNAVAILABLE' })
})

test('mobile inventory requests only Mobile with SMS and filters unsupported or wrong-country items', async () => {
  const provider = context({ available_phone_numbers: [
    { phone_number: '+447700900001', iso_country: 'GB', address_requirements: 'none',
      capabilities: { SMS: true, Voice: true } },
    { phone_number: '+447700900002', iso_country: 'GB', address_requirements: 'none', capabilities: { sms: false } },
    { phone_number: '+420770900001', iso_country: 'CZ', address_requirements: 'none', capabilities: { sms: true } },
    { phone_number: '+447700900003', iso_country: 'GB', address_requirements: 'none',
      capabilities: { sms: true, voice: false } },
    { phone_number: '+447700900004', iso_country: 'GB', address_requirements: 'none', capabilities: {} },
    { phone_number: '+447700900005', iso_country: 'GB', address_requirements: 'none', capabilities: { sms: true, SMS: false } },
  ] })
  const original = provider.fetchImpl
  provider.fetchImpl = async (url, init) => {
    assert.match(String(url), /\/GB\/Mobile.json\?SmsEnabled=true/)
    assert.equal(init?.redirect, 'error')
    return original(url, init)
  }
  assert.deepEqual(await smsMobileInventory(provider, 'GB'), [
    { number: '+447700900001', country: 'GB', mobile: true, sms: true, voice: true,
      addressRequirements: 'none', available: true },
    { number: '+447700900003', country: 'GB', mobile: true, sms: true, voice: false,
      addressRequirements: 'none', available: true },
  ])
  const voiceOnly = context({ available_phone_numbers: [
    { phone_number: '+447700900001', iso_country: 'GB', address_requirements: 'none',
      capabilities: { SMS: true, Voice: true } },
    { phone_number: '+447700900003', iso_country: 'GB', address_requirements: 'none',
      capabilities: { SMS: true, Voice: false } },
  ] })
  const fetchVoice = voiceOnly.fetchImpl
  voiceOnly.fetchImpl = async (url, init) => {
    assert.equal(new URL(String(url)).searchParams.get('VoiceEnabled'), 'true')
    return fetchVoice(url, init)
  }
  assert.deepEqual((await smsMobileInventory(voiceOnly, 'GB', undefined, true)).map((row) => row.number),
    ['+447700900001'])
  assert.equal(await smsFindAvailableNumber(voiceOnly, 'GB', '+447700900003', true), null)
})

test('owned number voice capability is read independently of SMS', async () => {
  const sid = 'PN' + 'd'.repeat(32)
  const base = { sid, account_sid: 'AC' + 'a'.repeat(32), phone_number: '+447700900001' }
  const voice = await smsReadOwnedNumber(context({ ...base, capabilities: { sms: false, voice: true } }), sid)
  assert.equal(voice?.capabilities.voice, true)
  assert.equal(voice?.capabilities.sms, false)
  const unknown = await smsReadOwnedNumber(context(base), sid)
  assert.equal(unknown?.capabilities.voice, null)
  const contradictory = await smsReadOwnedNumber(context({ ...base,
    capabilities: { voice: true, Voice: false } }), sid)
  assert.equal(contradictory?.capabilities.voice, false)
})

test('mutation transport timeout is uncertain; reads are safely retryable', async () => {
  const provider = context(null)
  provider.fetchImpl = async () => { throw new Error('private provider detail') }
  await assert.rejects(smsAcquireNumber(provider, { number: '+447700900001', operationId: 'op',
    bundleSid: null, inboundUrl: 'https://example.com/inbound' }), (error: unknown) =>
    error instanceof SmsProviderError && error.uncertain && !error.message.includes('private'))
  await assert.rejects(smsProviderRequest(provider, 'pricing', '/v1/PhoneNumbers/Countries/GB'),
    (error: unknown) => error instanceof SmsProviderError && !error.uncertain)
})

test('provider errors expose only structural numeric code, never body message', async () => {
  await assert.rejects(smsProviderRequest(context({ code: 21610, message: 'customer and private cost' }, 400),
    'api', '/test', { method: 'POST' }), (error: unknown) => error instanceof SmsProviderError
      && error.code === 'TWILIO_21610' && !error.uncertain && !error.message.includes('cost'))
})

test('signature binds exact configured URL and every original field using the auth token', () => {
  const fields = { To: '+447700900001', Body: 'čau, heyy', From: '+447700900002', FutureField: 'value' }
  const publicUrl = 'https://example.com/inbound?allocation=1'
  const authToken = 'test-only-token'
  const text = Object.keys(fields).sort().reduce((value,
    key) => value + key + fields[key as keyof typeof fields], publicUrl)
  const signature = createHmac('sha1', authToken).update(text).digest('base64')
  assert.equal(verifySmsWebhook({ fields, publicUrl, authToken, signature }), true)
  assert.equal(verifySmsWebhook({ fields: { ...fields, FutureField: 'changed' }, publicUrl, authToken,
    signature }), false)
  assert.equal(verifySmsWebhook({ fields, publicUrl: publicUrl + '2', authToken, signature }), false)
  assert.equal(verifySmsWebhook({ fields, publicUrl, authToken: 'api-key-secret', signature }), false)
})

test('a chosen number is asked for exactly, with the inventory filters, because every listing is a new sample', async () => {
  let read = 0
  const provider = context(null)
  provider.fetchImpl = async (url) => {
    const query = new URL(String(url)).searchParams
    assert.equal(query.get('SmsEnabled'), 'true')
    const contains = query.get('Contains')
    read++
    const rows = contains ? [{ phone_number: contains, iso_country: 'GB', address_requirements: 'none',
      capabilities: { SMS: true } }, { phone_number: '+447366321982', iso_country: 'GB', address_requirements: 'none',
      capabilities: { SMS: true } }] : [{ phone_number: `+44736632${String(read).padStart(4, '0')}`,
      iso_country: 'GB', address_requirements: 'none', capabilities: { SMS: true } }]
    return Response.json({ available_phone_numbers: rows })
  }
  const listed = (await smsMobileInventory(provider, 'GB'))[0]!.number
  assert.equal((await smsMobileInventory(provider, 'GB')).some((row) => row.number === listed), false,
    'A second listing no longer holds the chosen number')
  assert.equal((await smsFindAvailableNumber(provider, 'GB', '+447366321981'))?.number, '+447366321981')
  assert.equal(await smsFindAvailableNumber(provider, 'CZ', '+447366321981'), null,
    'A number of another country is not the chosen one')
})

test('digits a person wants in the number are the provider search, and anything else is refused before it', async () => {
  const asked: (string | null)[] = []
  const provider = context(null)
  provider.fetchImpl = async (url) => {
    asked.push(new URL(String(url)).searchParams.get('Contains'))
    return Response.json({ available_phone_numbers: [{ phone_number: '+447888870430', iso_country: 'GB',
      address_requirements: 'none', capabilities: { SMS: true } }] })
  }
  assert.equal((await smsMobileInventory(provider, 'GB', '8888'))[0]?.number, '+447888870430')
  await smsMobileInventory(provider, 'GB')
  assert.deepEqual(asked, ['8888', null])
  for (const digits of ['8', '12345678901', '88a8', '+447']) {
    await assert.rejects(smsMobileInventory(provider, 'GB', digits))
  }
  assert.equal(asked.length, 2)
})

test('a signed branded inbound SMS is read from Twilio without treating the sender as a phone number', async () => {
  const sid = 'SM' + 'f'.repeat(32)
  const accountSid = 'AC' + 'a'.repeat(32)
  const sender = 'Apple'
  const recipient = '+447700900001'
  const fields = { AccountSid: accountSid, MessageSid: sid, From: sender, To: recipient,
    Body: 'Verification message', NumMedia: '0' }
  const publicUrl = 'https://example.com/inbound?allocation=1'
  const signature = createHmac('sha1', 'test-only-token')
    .update(Object.keys(fields).sort().reduce((value, key) => value + key + fields[key as keyof typeof fields],
      publicUrl)).digest('base64')
  assert.equal(verifySmsWebhook({ fields, publicUrl, authToken: 'test-only-token', signature }), true)
  assert.equal(SmsInboundWebhook.parse(fields).From, sender)
  const created = 'Mon, 26 Oct 2026 21:16:10 +0000'
  const provider = context({ sid, account_sid: accountSid, from: sender, to: recipient,
    status: 'received', error_code: 11200, direction: 'inbound', date_created: created })
  assert.equal((await smsReadInboundCreation(provider, { messageSid: sid, from: sender, to: recipient }))
    .toISOString(), '2026-10-26T21:16:10.000Z')
  await assert.rejects(smsReadInboundCreation(provider, { messageSid: sid, from: '+447700900002',
    to: recipient }), { code: 'RECEIPT_MISMATCH' })
})