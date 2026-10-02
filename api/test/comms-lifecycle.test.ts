import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { CustomerProviderError, type CustomerProvider } from '../src/services/comms/customer-provider.js'
import { createDeepCrmCustomerProvider } from '../src/services/comms/deepcrm-customer.js'
import { createHubSpotCustomerProvider } from '../src/services/comms/hubspot-customer.js'
import { createCommsLifecycleReader } from '../src/services/comms/overview-lifecycle.js'

import { createOverviewFixture, overviewActor } from './comms-overview-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const scope = { orgId: 'uoa-org-1', teamId: 'uoa-team-1' }

test('HubSpot counts every visible lifecycle stage in display order', async () => {
  const searches: unknown[] = []
  const provider = createHubSpotCustomerProvider({
    ...scope,
    accessToken: 'test-token',
    fetchImpl: async (url, init) => {
      if (String(url).endsWith('/contacts/lifecyclestage')) {
        return new Response(JSON.stringify({ options: [
          { value: 'customer', label: 'Customer', displayOrder: 2 },
          { value: 'lead', label: 'Lead', displayOrder: 1 },
          { value: 'legacy', label: 'Legacy', displayOrder: 3, hidden: true },
          { value: 'other', label: 'Other', displayOrder: 4 },
        ] }), { status: 200 })
      }
      const body = JSON.parse(String(init?.body)) as {
        filterGroups: Array<{ filters: Array<{ value: string }> }>
      }
      searches.push(body)
      const value = body.filterGroups[0]?.filters[0]?.value
      return new Response(JSON.stringify({ total: value === 'lead' ? 12 : value === 'customer' ? 3 : 0 }), { status: 200 })
    },
  })
  assert.deepEqual(await provider.lifecycleSummary(), {
    stages: [
      { key: 'lead', label: 'Lead', count: 12 },
      { key: 'customer', label: 'Customer', count: 3 },
      { key: 'other', label: 'Other', count: 0 },
    ],
    total: 15,
  })
  assert.equal(searches.length, 3, 'a hidden stage is neither listed nor counted')
})

test('DeepCRM counts by its lifecycle select, or says it cannot', async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  const provider = (attributes: unknown[]) => createDeepCrmCustomerProvider({
    ...scope,
    objectType: 'person',
    displayNameAttribute: 'full_name',
    call: async (tool, args) => {
      calls.push({ tool, args })
      const value = (args.filter as { value?: string } | undefined)?.value
      return {
        isError: false,
        content: [],
        structuredContent: tool === 'crm_schema_get' ? { attributes } : { count: value === 'active' ? 4 : 1 },
      }
    },
  })
  const summary = await provider([{
    slug: 'lifecycle_stage', type: 'select', archived_at: null,
    config: { type: 'select', options: [
      { id: 'prospect', label: 'Prospect' },
      { id: 'active', label: 'Active' },
      { id: 'old', label: 'Old', archived: true },
    ] },
  }]).lifecycleSummary()
  assert.deepEqual(summary, {
    stages: [{ key: 'prospect', label: 'Prospect', count: 1 }, { key: 'active', label: 'Active', count: 4 }],
    total: 5,
  })
  assert.deepEqual(calls.slice(0, 2), [
    { tool: 'crm_schema_get', args: { object_type: 'person' } },
    { tool: 'crm_records_count', args: {
      object_type: 'person', filter: { attribute: 'lifecycle_stage', op: 'eq', value: 'prospect' },
    } },
  ])
  await assert.rejects(provider([{ slug: 'full_name', type: 'text' }]).lifecycleSummary(),
    (error: unknown) => error instanceof CustomerProviderError && error.code === 'UNAVAILABLE')
})

databaseTest('the lifecycle row follows the visible CRM authorities and caches per caller', async () => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  try {
    const { org, me, mate, teamA } = fixture
    let clock = 1_000_000
    let lookups = 0
    let failing = false
    const fakeProvider = {
      lifecycleSummary: async () => {
        lookups += 1
        if (failing) throw new CustomerProviderError('UNAVAILABLE', 'down')
        return { stages: [{ key: 'lead', label: 'Lead', count: 2 }], total: 2 }
      },
    } as unknown as CustomerProvider
    const read = createCommsLifecycleReader({
      prisma, secretResolver: { resolve: async () => null },
      deepCrm: { mcpUrl: 'https://crm.example.test/mcp', identity: null },
      resolveProvider: async () => fakeProvider, now: () => clock,
    })
    const meActor = overviewActor(org.id, me.id)
    assert.deepEqual(await read(meActor, 'request-1'), { state: 'not_configured' })
    await prisma.commsCrmAuthority.create({ data: {
      organizationId: org.id, teamId: teamA.id, provider: 'hubspot', connectionRef: 'opaque',
    } })
    const ready = {
      state: 'ready', teamId: teamA.id, provider: 'hubspot',
      stages: [{ key: 'lead', label: 'Lead', count: 2 }], total: 2,
    }
    assert.deepEqual(await read(meActor, 'request-1'), ready)
    assert.deepEqual(await read(meActor, 'request-1'), ready)
    assert.equal(lookups, 1, 'a second read within a minute is the cached answer')
    await read(overviewActor(org.id, mate.id), 'request-2')
    assert.equal(lookups, 2, 'another person never receives the first person\'s answer')
    clock += 61_000
    failing = true
    assert.deepEqual(await read(meActor, 'request-1'), { state: 'unavailable', provider: 'hubspot' })
    assert.equal(lookups, 3, 'an expired answer is asked again')
    const second = await prisma.team.create({ data: { projectId: teamA.projectId, name: 'Second' } })
    await prisma.teamMember.create({ data: { teamId: second.id, userId: me.id } })
    await prisma.commsCrmAuthority.create({ data: {
      organizationId: org.id, teamId: second.id, provider: 'hubspot', connectionRef: 'opaque-2',
    } })
    failing = false
    // A second team of theirs never widens the read: the selected team answers.
    assert.deepEqual(await read(meActor, 'request-4'), ready)
    assert.deepEqual(await read(meActor, 'request-3', teamA.id), ready)
  } finally {
    await fixture.cleanup()
    await prisma.$disconnect()
  }
})
