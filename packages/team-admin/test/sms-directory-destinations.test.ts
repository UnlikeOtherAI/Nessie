import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { readSmsDirectory } from '../src/sms-directory.js'
import type { SmsActor, SmsDomainDeps } from '../src/sms-domain.js'

const id = '11111111-1111-4111-8111-111111111111'
const sid = (prefix: string) => prefix + 'a'.repeat(32)
test('fresh verified destinations appear before enablement; stale enabled permissions remain removable', async () => {
  let candidates = ['GB', 'DE']
  const number = { id, revision: 1, number: '+447700900001', name: 'Sales', description: '', country: 'GB',
    businessId: id, applicationId: id, business: { details: { name: 'Example' } }, allocations: [], operations: [],
    accountSid: sid('AC'), serviceSid: sid('MG'), providerSid: sid('PN'), status: 'active',
    routingReady: true, registrationReady: true, smartEncoding: true, validityPeriod: 36000, destinations: ['CZ'] }
  const actor = { organizationId: id, userId: id, authorizeAdministration: async () => 'allowed' as const } as SmsActor
  const deps = { prisma: {
    smsNumber: { findMany: async () => [number] }, smsBusiness: { findMany: async () => [] },
  } as unknown as PrismaClient,
    readDestinationCandidates: async () => candidates,
    provider: { config: { accountSid: sid('AC'), apiKeySid: sid('SK'), apiKeySecret: 'test', webhookAuthToken: 'test' },
      fetchImpl: async (url: string | URL | Request) => new Response(JSON.stringify(String(url).includes('/PhoneNumbers?')
        ? { phone_numbers: [{ sid: sid('PN'), service_sid: sid('MG'), account_sid: sid('AC'), phone_number: number.number }],
          meta: { next_page_url: null } }
        : { sid: sid('MG'), account_sid: sid('AC'), friendly_name: 'Sales', use_inbound_webhook_on_number: true,
          smart_encoding: true, validity_period: 36000 })) },
  } as unknown as SmsDomainDeps
  const first = await readSmsDirectory(deps, actor, [])
  assert.deepEqual(first.numbers[0]?.destinations.map(({ country, enabled, providerState }) =>
    ({ country, enabled, providerState })), [
    { country: 'GB', enabled: false, providerState: 'ready' },
    { country: 'DE', enabled: false, providerState: 'ready' },
    { country: 'CZ', enabled: true, providerState: 'unknown' },
  ])
  assert.deepEqual(number.destinations, ['CZ'], 'Discovery does not grant a destination')
  candidates = []
  const expired = await readSmsDirectory(deps, actor, [])
  assert.deepEqual(expired.numbers[0]?.destinations.map((row) => row.country), ['CZ'])
  let admitted = false
  await assert.rejects(readSmsDirectory({ ...deps, readDestinationCandidates: async () => {
    admitted = true; return ['GB']
  } }, { ...actor, authorizeAdministration: async () => 'forbidden' }, []), /Phone number operation unavailable/)
  assert.equal(admitted, false, 'Directory discovery still requires live organisation authority')
})
