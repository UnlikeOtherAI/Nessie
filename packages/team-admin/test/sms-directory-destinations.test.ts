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

test('a directory reads each service once and filters its members to this request', async () => {
  const shared = sid('MG')
  const account = sid('AC')
  const numbers = ['a', 'b'].map((letter, index) => ({
    id: id.slice(0, -1) + index, number: '+44770090000' + index, providerSid: 'PN' + letter.repeat(32),
    revision: 1, name: 'Sales', description: '', country: 'GB', businessId: id, applicationId: id,
    business: { details: {} }, allocations: [], operations: [], accountSid: account, serviceSid: shared,
    status: 'active', routingReady: true, registrationReady: true, smartEncoding: true, validityPeriod: 36000,
    destinations: [],
  }))
  const members = [...numbers, { providerSid: 'PN' + 'c'.repeat(32), number: '+447700900003' }]
  let serviceReads = 0
  let memberReads = 0
  let checks = 0
  let membershipReads = 0
  let destinationReads = 0
  const actor: SmsActor = {
    organizationId: id, userId: id, authorizeAdministration: async () => { checks += 1; return 'allowed' },
    authorizeTargetTeam: async () => false,
  }
  const deps = {
    prisma: {
      smsNumber: { findMany: async ({ where, select }: { where: { allocations?: unknown }; select?: unknown }) => {
        if (select) {
          assert.deepEqual(where, { organizationId: id, serviceSid: shared })
          assert.deepEqual(select, { providerSid: true })
          membershipReads += 1
        }
        return where.allocations ? numbers.slice(0, 1) : numbers
      } },
      smsBusiness: { findMany: async () => [] },
    },
    readDestinationCandidates: async () => { destinationReads += 1; return [] },
    provider: {
      config: { accountSid: account, apiKeySid: sid('SK'), apiKeySecret: 'test', webhookAuthToken: 'test' },
      fetchImpl: async (url: string | URL | Request) => {
        if (String(url).includes('/PhoneNumbers?')) {
          memberReads += 1
          return Response.json({ phone_numbers: members.map(row => ({
            sid: row.providerSid, service_sid: shared, account_sid: account, phone_number: row.number,
          })), meta: { next_page_url: null } })
        }
        serviceReads += 1
        return Response.json({ sid: shared, account_sid: account, friendly_name: 'Sales',
          use_inbound_webhook_on_number: true, smart_encoding: true, validity_period: 36000 })
      },
    },
  } as unknown as SmsDomainDeps
  const directory = await readSmsDirectory(deps, actor, [])
  assert.deepEqual(directory.numbers.map(row => row.serviceNumbers), numbers.map(() => numbers.map(row => row.number)))
  assert.deepEqual([serviceReads, memberReads, membershipReads, destinationReads, checks], [1, 1, 1, 2, 1])
  for (const [team, acquisition] of [[id, undefined], [undefined, id]]) {
    const selected = await readSmsDirectory(deps, actor, [], team, acquisition)
    assert.deepEqual(selected.numbers.map(row => row.serviceNumbers), [[numbers[0]!.number]])
  }
  assert.deepEqual([serviceReads, memberReads, membershipReads, destinationReads, checks], [3, 3, 1, 3, 2])
})
