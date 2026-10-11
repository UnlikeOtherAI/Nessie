import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { configuredSmsDestinationReadiness, configuredSmsDestinationCandidates } from '../src/sms-destination-readiness.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'

const sid = (prefix: string) => prefix + 'a'.repeat(32)
const observed = Date.parse('2026-10-11T10:00:00Z')
const evidence = { version: 1, accountSid: sid('AC'), region: 'ie1',
  source: 'twilio-console-and-country-guidelines', observedAt: new Date(observed).toISOString(),
  expiresAt: new Date(observed + 3600000).toISOString(),
  routes: [{ senderCountry: 'GB', destinationCountries: ['GB', 'CZ'] }] }
const input = { numberId: 'number', country: 'CZ', serviceSid: sid('MG') }
const fixture = (override: unknown = evidence) => {
  let now = new Date(observed + 1000), calls = 0
  const number = { accountSid: sid('AC'), providerSid: sid('PN'), serviceSid: sid('MG'),
    number: '+447700900001', country: 'GB' }
  const prisma = { smsNumber: { findUnique: async () => number } } as unknown as PrismaClient
  const provider: SmsProviderContext = { config: { accountSid: sid('AC'), region: 'ie1',
    apiKeySid: sid('SK'), apiKeySecret: 'test', webhookAuthToken: 'test' }, fetchImpl: async () => {
    calls++
    return new Response(JSON.stringify({ sid: sid('PN'), account_sid: sid('AC'), service_sid: sid('MG'),
      phone_number: number.number }))
  } }
  const config = { prisma, provider, evidence: JSON.stringify(override), now: () => now, warn: () => {} }
  const verify = configuredSmsDestinationReadiness(config)
  const candidates = configuredSmsDestinationCandidates(config)
  return { verify, candidates, number, provider, calls: () => calls,
    time: (value: number) => { now = new Date(value) } }
}

test('operator evidence only permits the inspected account/region/sender/destination route while fresh', async () => {
  const f = fixture()
  assert.equal(await f.verify(input), true)
  assert.equal(f.calls(), 1)
  assert.equal(await f.verify({ ...input, country: 'DE' }), false)
  f.number.country = 'CZ'
  assert.equal(await f.verify(input), false)
  f.number.country = 'GB'
  f.time(observed + 3600000)
  assert.equal(await f.verify(input), false)
  f.time(observed - 1)
  assert.equal(await f.verify(input), false)
  assert.equal(f.calls(), 1)
})

test('missing, malformed, mismatched and invalid-lifetime evidence never grants a destination', async () => {
  for (const value of [null, {}, { ...evidence, accountSid: 'AC' + 'b'.repeat(32) },
    { ...evidence, region: 'us1' }, { ...evidence, source: 'a-price' },
    { ...evidence, expiresAt: new Date(observed - 1).toISOString() },
    { ...evidence, routes: [evidence.routes[0], evidence.routes[0]] }]) {
    const f = fixture(value)
    assert.equal(await f.verify(input), false)
    assert.equal(f.calls(), 0)
  }
})

test('regional provider membership must still match and a provider outage fails closed', async () => {
  const f = fixture()
  f.number.serviceSid = 'MG' + 'b'.repeat(32)
  assert.equal(await f.verify(input), false)
  f.number.serviceSid = sid('MG')
  f.provider.fetchImpl = async () => { throw new Error('unavailable') }
  assert.equal(await f.verify(input), false)
  f.provider.fetchImpl = async () => new Response(JSON.stringify({ sid: sid('PN'), account_sid: sid('AC'),
    service_sid: sid('MG'), phone_number: '+447700900099' }))
  assert.equal(await f.verify(input), false)
})


test('directory candidates expose the verified route with one provider read and disappear on expiry or changed membership', async () => {
  const f = fixture()
  assert.deepEqual(await f.candidates(input), ['GB', 'CZ'])
  assert.equal(f.calls(), 1)
  f.number.serviceSid = 'MG' + 'b'.repeat(32)
  assert.deepEqual(await f.candidates(input), [])
  f.number.serviceSid = sid('MG')
  f.time(observed + 3600000)
  assert.deepEqual(await f.candidates(input), [])
  assert.equal(f.calls(), 1)
})


test('operator evidence cannot advertise or admit NANP destinations in IE1', async () => {
  const f = fixture({ ...evidence, routes: [{ senderCountry: 'GB', destinationCountries: ['US', 'CA', 'GU', 'DE'] }] })
  for (const country of ['US', 'CA', 'GU']) assert.equal(await f.verify({ ...input, country }), false)
  assert.equal(f.calls(), 0)
  assert.deepEqual(await f.candidates(input), ['DE'])
  assert.equal(f.calls(), 1)
})
