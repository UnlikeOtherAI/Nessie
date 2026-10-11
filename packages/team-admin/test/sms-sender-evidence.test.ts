import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { configuredSmsSenderReadiness } from '../src/sms-sender-readiness.js'
import type { SmsProviderContext } from '../src/sms-provider-request.js'

const sid = (prefix: string) => prefix + 'a'.repeat(32)
const request = { numberId: 'number', country: 'FR', providerSid: sid('PN') }
const evidence = { version: 1, accountSid: sid('AC'), region: 'ie1',
  source: 'twilio-console-and-country-guidelines', observedAt: '2026-10-11T10:00:00Z',
  expiresAt: '2026-11-11T10:00:00Z', routes: [{ senderCountry: 'FR', destinationCountries: ['FR'],
    senderRegistration: { state: 'verified', numberSids: [sid('PN')] } }] }
const fixture = (data: unknown = evidence) => {
  let now = new Date('2026-10-12T10:00:00Z'), calls = 0
  const number = { accountSid: sid('AC'), providerSid: sid('PN'), country: 'FR', number: '+33612345678' }
  const provider: SmsProviderContext = { config: { accountSid: sid('AC'), region: 'ie1',
    apiKeySid: sid('SK'), apiKeySecret: 'test', webhookAuthToken: 'test',
    us1: { apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'test', webhookAuthToken: 'test' } },
  fetchImpl: async () => {
    calls++
    return new Response(JSON.stringify({ sid: number.providerSid, account_sid: number.accountSid,
      phone_number: number.number, capabilities: { sms: true } }))
  } }
  const verify = configuredSmsSenderReadiness({ provider, evidence: JSON.stringify(data),
    prisma: { smsNumber: { findUnique: async () => number } } as unknown as PrismaClient, now: () => now })
  return { verify, number, calls: () => calls, time: (value: string) => { now = new Date(value) } }
}

test('explicit registered sender evidence admits a country outside the legacy list, only for its exact number', async () => {
  const f = fixture()
  assert.equal(await f.verify(request), true)
  assert.equal(await f.verify({ ...request, providerSid: 'PN' + 'c'.repeat(32) }), false)
  assert.equal(await f.verify({ ...request, country: 'AU' }), false)
  assert.equal(f.calls(), 1)
  f.time(evidence.expiresAt)
  assert.equal(await f.verify(request), false)
})

test('country evidence must explicitly establish sender registration and exact account/region freshness', async () => {
  for (const data of [
    { ...evidence, accountSid: 'AC' + 'b'.repeat(32) }, { ...evidence, region: 'us1' },
    { ...evidence, observedAt: '2027-01-01T00:00:00Z' },
    { ...evidence, routes: [{ senderCountry: 'FR', destinationCountries: ['FR'] }] },
  ]) {
    const f = fixture(data)
    assert.equal(await f.verify(request), false)
    assert.equal(f.calls(), 0)
  }
})

test('documented no-registration evidence still rechecks provider ownership and refuses IE1 +1 senders', async () => {
  const f = fixture({ ...evidence, routes: [{ senderCountry: 'FR', destinationCountries: ['FR'],
    senderRegistration: { state: 'not-required' } }] })
  assert.equal(await f.verify(request), true)
  f.number.accountSid = 'AC' + 'b'.repeat(32)
  assert.equal(await f.verify(request), false)
  f.number.accountSid = sid('AC')
  f.number.number = '+12025550100'
  assert.equal(await f.verify(request), false)
  assert.equal(f.calls(), 1)
})
