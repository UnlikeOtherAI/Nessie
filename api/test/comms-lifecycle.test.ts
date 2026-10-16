import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { CustomerProviderError, type CustomerProvider } from '../src/services/comms/customer-provider.js'
import { createDeepCrmCustomerProvider } from '../src/services/comms/deepcrm-customer.js'
import { createHubSpotCustomerProvider } from '../src/services/comms/hubspot-customer.js'
import { createCommsLifecycleReader, createCommsStagesReader } from '../src/services/comms/overview-lifecycle.js'
import type { resolveCustomerProvider } from '../src/services/comms/customer-provider-resolution.js'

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
  assert.deepEqual(await provider.lifecycleStages(), { stages: [
    { key: 'lead', label: 'Lead' }, { key: 'customer', label: 'Customer' }, { key: 'other', label: 'Other' },
  ] })
  assert.equal(searches.length, 0, 'labels read only property metadata, never customer searches')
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
  const crm = provider([{
    slug: 'lifecycle_stage', type: 'select', archived_at: null,
    config: { type: 'select', options: [
      { id: 'prospect', label: 'Prospect' },
      { id: 'active', label: 'Active' },
      { id: 'old', label: 'Old', archived: true },
    ] },
  }])
  assert.deepEqual(await crm.lifecycleStages(), { stages: [
    { key: 'prospect', label: 'Prospect' }, { key: 'active', label: 'Active' },
  ] })
  assert.deepEqual(calls, [{ tool: 'crm_schema_get', args: { object_type: 'person' } }],
    'metadata performs no record query or count')
  calls.length = 0
  const summary = await crm.lifecycleSummary()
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

databaseTest('stage metadata coalesces per viewer, keeps styles and never waits for counts', async () => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  try {
    const { org, me, mate, teamA, teamB } = fixture
    const authority = await prisma.commsCrmAuthority.create({ data: {
      organizationId: org.id, teamId: teamA.id, provider: 'hubspot', connectionRef: 'opaque',
      profileModel: { version: 1, objects: {}, relations: {}, presentations: [], optionStyles: [
        { objectId: 'contacts', objectType: 'contacts', fieldKey: 'lifecyclestage', optionKey: 'lead',
          icon: 'star', color: '#123456' },
      ] },
    } })
    let clock = 1_000_000
    let reads = 0
    let counts = 0
    let failed = false
    let release: () => void = () => undefined
    let held = new Promise<void>((resolve) => { release = resolve })
    let started: () => void = () => undefined
    const hasStarted = new Promise<void>((resolve) => { started = resolve })
    let countRelease: () => void = () => undefined
    const countHeld = new Promise<void>((resolve) => { countRelease = resolve })
    const viewers: string[] = []
    const deps = {
      prisma, secretResolver: { resolve: async () => null },
      deepCrm: { mcpUrl: 'https://crm.example.test/mcp', identity: null },
      now: () => clock,
      resolveProvider: async (input: Parameters<typeof resolveCustomerProvider>[0]) => {
        viewers.push(input.viewer.userId)
        return {
          lifecycleStages: async () => {
            reads += 1
            started()
            await held
            if (failed) throw new CustomerProviderError('UNAVAILABLE', 'metadata unavailable')
            return { stages: [{ key: 'lead', label: 'Lead' }] }
          },
          lifecycleSummary: async () => { counts += 1; await countHeld; return { stages: [], total: 0 } },
        } as unknown as CustomerProvider
      },
    }
    const stages = createCommsStagesReader(deps)
    const summary = createCommsLifecycleReader(deps)
    const actor = overviewActor(org.id, me.id)
    const first = stages(actor, 'one')
    await hasStarted
    const second = stages(actor, 'two')
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(reads, 1, 'concurrent readers share the still-held provider request')
    release()
    const ready = { state: 'ready', teamId: teamA.id, provider: 'hubspot',
      stages: [{ key: 'lead', label: 'Lead', icon: 'star', color: '#123456' }] }
    assert.deepEqual(await first, ready)
    assert.deepEqual(await second, ready)
    assert.equal(reads, 1, 'simultaneous reads share the provider metadata request')
    assert.equal(counts, 0, 'a stage label never counts contacts')
    const counted = summary(actor, 'slow-count')
    assert.deepEqual(await stages(actor, 'warm'), ready, 'pending counts cannot hold metadata')
    countRelease()
    await counted
    await stages(overviewActor(org.id, mate.id), 'other-viewer')
    assert.equal(reads, 2)
    assert.deepEqual(viewers.slice(0, 1), [me.id])
    assert.ok(viewers.includes(mate.id), 'the actual viewer is passed to the provider boundary')
    assert.deepEqual(await stages(actor, 'foreign-team', teamB.id), { state: 'not_configured' })
    assert.equal(reads, 2, 'a foreign team never reaches the provider')
    await prisma.commsCrmAuthority.update({ where: { id: authority.id }, data: { updatedAt: new Date() } })
    held = Promise.resolve()
    await stages(actor, 'edited-authority')
    assert.equal(reads, 3, 'authority revision retires old metadata')
    clock += 61_000
    failed = true
    assert.deepEqual(await stages(actor, 'failed'), { state: 'unavailable', provider: 'hubspot' })
    failed = false
    assert.deepEqual(await stages(actor, 'retry'), ready, 'unavailable answers are not cached as empty')
    await prisma.teamMember.deleteMany({ where: { teamId: teamA.id, userId: me.id } })
    assert.deepEqual(await stages(actor, 'revoked'), { state: 'not_configured' }, 'hits recheck team membership')
  } finally {
    await fixture.cleanup()
    await prisma.$disconnect()
  }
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
