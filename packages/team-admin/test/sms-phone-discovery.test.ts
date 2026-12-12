import assert from 'node:assert/strict'
import test from 'node:test'
import { phoneCountries, phoneDiscoveryContext, phoneOffersForCountry, smsFindAvailableNumber } from '../src/sms-provider-numbers.js'
import { smsBusinessAddressPolicy, smsRegulations, type SmsRegulation } from '../src/sms-provider-regulatory.js'
import { type SmsProviderContext } from '../src/sms-provider-request.js'

const provider = (respond: (url: URL, init?: RequestInit) => Response | Promise<Response>): SmsProviderContext => ({
  config: { accountSid: 'AC' + '1'.repeat(32),
    apiKeySid: 'fixture', apiKeySecret: 'fixture', webhookAuthToken: 'fixture' },
  fetchImpl: async (url, init) => respond(new URL(String(url)), init),
})
const resource = (types: string[], country = 'CZ') => ({ country_code: country, country,
  subresource_uris: Object.fromEntries(types.map((type) => [type, '/' + type])) })
const row = (phone_number: string, sms: boolean, voice: boolean, iso_country = 'CZ') => ({
  phone_number, capabilities: { sms, voice }, iso_country, address_requirements: 'any',
})
const empty = () => Response.json({ available_phone_numbers: [] })

test('Czech discovery keeps distinct voice-only and SMS-only rental classes', async () => {
  const metadata = resource(['local', 'mobile', 'toll_free'])
  const respond = (url: URL) => {
    if (url.pathname.endsWith('/AvailablePhoneNumbers.json')) return Response.json({ countries: [
      metadata, resource(['local'], 'DE'), resource(['toll_free'], 'AU'), resource([], 'NO'),
    ] })
    if (url.hostname === 'pricing.twilio.com') return Response.json({ iso_country: 'CZ', phone_number_prices: [
      { number_type: 'national', current_price: null }, { number_type: 'local', current_price: '1.00' },
    ] })
    if (url.pathname.endsWith('/CZ.json')) return Response.json(metadata)
    const sms = url.searchParams.has('SmsEnabled'), voice = url.searchParams.has('VoiceEnabled')
    if (sms && voice) return empty()
    const offer = url.pathname.endsWith('/Mobile.json') ? row('+420730000001', true, false)
      : url.pathname.endsWith('/TollFree.json') ? row('+420800000001', false, true) : row('+420910000001', false, true)
    const matches = (!sms || offer.capabilities.sms) && (!voice || offer.capabilities.voice)
    return Response.json({ available_phone_numbers: matches ? [offer] : [] })
  }
  const context = provider(respond)
  assert.deepEqual((await phoneCountries(context)).map((c) => c.country), ['CZ', 'DE', 'AU'])
  const result = await phoneOffersForCountry(context, 'CZ')
  assert.equal(result.incomplete, false)
  assert.deepEqual(result.numbers.map((n) => [n.numberType, n.sms, n.voice]), [
    ['mobile', true, false], ['national', false, true], ['toll-free', false, true],
  ])
  assert.equal(await smsFindAvailableNumber(context, 'CZ', '+420910000001', true, 'local', false), null)
  const selected = await smsFindAvailableNumber(context, 'CZ', '+420910000001', true, 'national', false)
  assert.equal(selected?.numberType, 'national')
})

test('dual-only query finds dual stock; an advertised but failed search preserves other samples', async () => {
  const result = await phoneOffersForCountry(provider((url) => {
    if (url.pathname.endsWith('/GB.json')) return Response.json(resource(['mobile'], 'GB'))
    if (!url.searchParams.has('VoiceEnabled')) return Response.json({ code: 20404 }, { status: 404 })
    return Response.json({ available_phone_numbers: url.searchParams.has('SmsEnabled')
      ? [row('+447700900001', true, true, 'GB')] : [row('+447700900002', false, true, 'GB')] })
  }), 'GB')
  assert.deepEqual(result.numbers.map((n) => [n.sms, n.voice]), [[true, true], [false, true]])
  assert.equal(result.incomplete, true)
})

test('verified empty stock, unavailable stock and a deadline have distinct outcomes', async () => {
  const stock = (read: SmsProviderContext['fetchImpl']) => provider((url, init) => url.pathname.endsWith('/CZ.json')
    ? Response.json(resource(['mobile'])) : read(url, init))
  assert.deepEqual(await phoneOffersForCountry(stock(async () => empty()), 'CZ'), { numbers: [], incomplete: false })
  await assert.rejects(phoneOffersForCountry(stock(async () => Response.json({ code: 20404 }, { status: 404 })), 'CZ'),
    { code: 'TWILIO_20404' })
  const controller = new AbortController()
  const context = stock(async (_url, init) => {
    controller.abort()
    init?.signal?.throwIfAborted()
    return empty()
  })
  await assert.rejects(phoneOffersForCountry(phoneDiscoveryContext(context, controller.signal), 'CZ'),
    { code: 'TRANSPORT_UNAVAILABLE' })
})

const regulation: SmsRegulation = { iso_country: 'CZ', number_type: 'mobile', end_user_type: 'business',
  sid: 'RN' + '2'.repeat(32), requirements: { end_user: [], supporting_document: [] } }
const heading = (type: string) => '<h2>Czech Republic: ' + type + ' Numbers</h2>'
const requirements = (who: string, text: string) =>
  '<p>Requirements for ' + who + '</p><table><tr><td>Business Address<br>' + text + '</td></tr></table>'
const worldwide = 'May be anywhere in the world'
const domestic = 'Must be within Czech Republic'
const locality = "Must be within locality or region covered by the phone number's prefix"
const page = '<h1>Czech Republic (CZ)</h1>' + heading('Mobile') + requirements('Businesses', worldwide)
  + heading('Local') + requirements('Individuals', worldwide) + requirements('Businesses', locality)
  + heading('National, Toll-Free') + requirements('Businesses', domestic)
const guidance = (html: string) => provider((url, init) => {
  assert.equal(url.href, 'https://www.twilio.com/en-us/guidelines/cz/regulatory')
  assert.equal(new Headers(init?.headers).has('authorization'), false)
  return new Response(html, { headers: { 'Content-Type': 'text/html' } })
})

test('only the matching country, number class and business address table establish residency', async () => {
  for (const [number_type, policy] of [['mobile', 'worldwide'], ['local', 'locality'], ['national', 'domestic'],
    ['toll-free', 'domestic']] as const) {
    assert.equal(await smsBusinessAddressPolicy(guidance(page), { ...regulation, number_type }), policy)
  }
  for (const html of [page.replace('(CZ)', '(SK)'), page.replace('Businesses', 'Individuals'),
    page.replace(worldwide, worldwide + ' if pre-approved'), page.replace('Mobile Numbers', 'National Numbers')]) {
    assert.equal(await smsBusinessAddressPolicy(guidance(html), regulation), 'unknown')
  }
  assert.equal(await smsBusinessAddressPolicy(guidance(page), { ...regulation, requirements: {
    end_user: [{ fields: ['business_address'], detailed_fields: [
      { machine_name: 'business_address', friendly_name: 'Address', description: domestic },
    ] }], supporting_document: [],
  } }), 'unknown')
})

test('a regulation for another number class cannot qualify the application', async () => {
  const context = provider((url) => {
    assert.equal(url.searchParams.get('NumberType'), 'national')
    assert.equal(url.searchParams.get('EndUserType'), 'business')
    return Response.json({ results: [regulation], meta: { next_page_url: null } })
  })
  await assert.rejects(smsRegulations(context, 'CZ', 'national'), { code: 'REGULATION_COUNTRY_MISMATCH' })
})
