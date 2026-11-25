import assert from 'node:assert/strict'
import test from 'node:test'
import { phoneCountryChoices } from '../src/sms-country-choices.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'

const fixture = (respond: (url: URL) => Response | Promise<Response>): SmsProviderContext => ({
  config: { accountSid: 'AC' + '1'.repeat(32), apiKeySid: 'fixture', apiKeySecret: 'fixture', webhookAuthToken: 'fixture' },
  fetchImpl: async (url, init) => {
    assert.equal(init?.method ?? 'GET', 'GET')
    if (String(url).startsWith('https://www.twilio.com/')) assert.equal(new Headers(init?.headers).has('Authorization'), false)
    return respond(new URL(String(url)))
  },
})
const empty = (country: string) => Response.json({ country_code: country, subresource_uris: {} })
const offer = (phone_number: string, address_requirements: string, sms: boolean, voice: boolean | null) => ({
  phone_number, iso_country: 'CZ', address_requirements, capabilities: voice === null ? { sms } : { voice, sms },
})
const metadata = () => Response.json({ country_code: 'CZ', subresource_uris: { mobile: '/mobile', local: '/local', toll_free: '/toll_free' } })
const regulation = (number_type: string) => ({ sid: 'RN' + '2'.repeat(32), iso_country: 'CZ', number_type,
  end_user_type: 'business', requirements: { end_user: [], supporting_document: [] } })
const guidance = () => new Response('<h1>Czech Republic (CZ)</h1>'
  + '<h2>Czech Republic: Mobile Numbers</h2><p>Requirements for Businesses</p><table><tr><td>Business Address<br>May be anywhere in the world</td></tr></table>'
  + '<h2>Czech Republic: National Numbers</h2><p>Requirements for Businesses</p><table><tr><td>Business Address<br>Must be within Czech Republic</td></tr></table>',
{ headers: { 'Content-Type': 'text/html' } })

test('summaries group only compatible stock, check each active rental class and share one guidance page', async () => {
  const requests: URL[] = []
  const provider = fixture((url) => {
    requests.push(url)
    if (url.pathname.endsWith('/CZ.json')) return metadata()
    if (url.hostname === 'pricing.twilio.com') return Response.json({ iso_country: 'CZ', phone_number_prices: [
      { number_type: 'national' }, { number_type: 'local' },
    ] })
    if (url.pathname.endsWith('/Mobile.json')) return Response.json({ available_phone_numbers: [
      offer('+420730000001', 'any', true, false), offer('+420730000002', 'local', false, true),
      offer('+420730000003', 'foreign', true, null),
    ] })
    if (url.pathname.endsWith('/Local.json')) return Response.json({ available_phone_numbers: [
      offer('+420910000001', 'none', false, true),
    ] })
    if (url.pathname.endsWith('/TollFree.json')) return Response.json({ available_phone_numbers: [] })
    if (url.pathname.endsWith('/Regulations')) {
      assert.equal(url.searchParams.get('EndUserType'), 'business')
      const type = url.searchParams.get('NumberType')!
      return Response.json({ results: type === 'national' ? [] : [regulation(type)], meta: { next_page_url: null } })
    }
    if (url.href === 'https://www.twilio.com/en-us/guidelines/cz/regulatory') return guidance()
    throw new Error('Unexpected discovery read')
  })
  const choices = await Promise.all(Array.from({ length: 8 }, () => phoneCountryChoices(provider, 'CZ')))
  const expected = { country: 'CZ', types: [
    { numberType: 'mobile', addressPolicy: 'worldwide', sms: true, voice: false },
    { numberType: 'mobile', addressPolicy: 'domestic', sms: false, voice: true },
    { numberType: 'mobile', addressPolicy: 'unknown', sms: true, voice: false },
    { numberType: 'national', addressPolicy: 'domestic', sms: false, voice: true },
  ], incomplete: true }
  for (const choice of choices) assert.deepEqual(choice, expected)
  assert.deepEqual(await phoneCountryChoices(provider, 'CZ'), expected)
  assert.equal(requests.filter((url) => url.pathname.endsWith('/CZ.json')).length, 1)
  assert.deepEqual(requests.filter((url) => url.pathname.endsWith('/Regulations')).map((url) => url.searchParams.get('NumberType')), ['mobile', 'national'])
  assert.equal(requests.filter((url) => url.hostname === 'www.twilio.com').length, 1)
  assert.ok(!requests.some((url) => url.pathname.endsWith('/AvailablePhoneNumbers.json')))
})

test('failed and partial reads retry sooner than complete reads, and providers have separate caches', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  let count = 0
  const provider = fixture((url) => {
    if (url.pathname.endsWith('/CZ.json')) {
      count++
      if (count === 1) throw new Error('Offline')
      return count === 2 ? metadata() : empty('CZ')
    }
    if (url.pathname.endsWith('/Mobile.json')) return Response.json({ available_phone_numbers: [offer('+420730000001', 'any', true, true)] })
    if (url.pathname.endsWith('/Regulations')) return Response.json({ results: [regulation('mobile'), regulation('mobile')], meta: { next_page_url: null } })
    throw new Error('Unavailable')
  })
  await assert.rejects(phoneCountryChoices(provider, 'CZ'))
  await assert.rejects(phoneCountryChoices(provider, 'CZ'))
  assert.equal(count, 1)
  t.mock.timers.tick(6_000)
  const partial = await phoneCountryChoices(provider, 'CZ')
  assert.deepEqual(partial, { country: 'CZ', incomplete: true, types: [
    { numberType: 'mobile', addressPolicy: 'unknown', sms: true, voice: true },
  ] })
  assert.deepEqual(await phoneCountryChoices(fixture(() => empty('CZ')), 'CZ'), { country: 'CZ', types: [], incomplete: false })
  t.mock.timers.tick(6_000)
  assert.deepEqual(await phoneCountryChoices(provider, 'CZ'), { country: 'CZ', types: [], incomplete: false })
  t.mock.timers.tick(6_000)
  await phoneCountryChoices(provider, 'CZ')
  assert.equal(count, 3)
  t.mock.timers.tick(60_001)
  await phoneCountryChoices(provider, 'CZ')
  assert.equal(count, 4)
  provider.config.accountSid = 'AC' + '2'.repeat(32)
  await phoneCountryChoices(provider, 'CZ')
  assert.equal(count, 5)
})

test('concurrent country scans queue across independent callers and shed excess work', async () => {
  let active = 0, peak = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const provider = fixture(async (url) => {
    peak = Math.max(++active, peak)
    await gate
    active--
    return empty(url.pathname.slice(-7, -5))
  })
  const countries = Array.from({ length: 16 }, (_, i) => 'A' + String.fromCharCode(65 + i))
  const done = Promise.allSettled(countries.map((country) => phoneCountryChoices(provider, country)))
  assert.equal(peak, 2)
  release()
  const results = await done
  assert.equal(peak, 2)
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 14)
  for (const failure of results.filter((result) => result.status === 'rejected')) assert.equal(failure.reason.code, 'DISCOVERY_BUSY')
})
