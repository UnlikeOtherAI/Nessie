import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createDeepCrmCustomerProvider } from '../src/services/comms/deepcrm-customer.js'
import { createHubSpotCustomerProvider, probeHubSpotPortalId } from '../src/services/comms/hubspot-customer.js'

const scope = { orgId: 'uoa-org-1', teamId: 'uoa-team-1' }

test('DeepCRM uses public tools and preserves provider scope without storing a profile', async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  const provider = createDeepCrmCustomerProvider({
    ...scope,
    objectType: 'person',
    displayNameAttribute: 'full_name',
    emailAttribute: 'email',
    now: () => new Date('2026-09-28T12:00:00Z'),
    call: async (tool, args) => {
      calls.push({ tool, args })
      return {
        isError: false,
        content: [],
        structuredContent: tool === 'crm_records_query'
          ? { records: [{ id: 'record-1', display_name: 'Ada', version: 3 }], next_cursor: null }
          : { record: { id: 'record-2', display_name: 'Grace', version: 1 } },
      }
    },
  })
  const page = await provider.list({ limit: 25 })
  assert.deepEqual(page.records[0]?.key, {
    provider: 'deepcrm', ...scope, recordId: 'record-1',
  })
  assert.equal(page.records[0]?.sourceVersion, '3')
  assert.deepEqual(calls[0], {
    tool: 'crm_records_query', args: { object_type: 'person', cursor: undefined, limit: 25 },
  })
  await provider.create({ displayName: 'Grace', email: 'grace@example.test' })
  assert.deepEqual(calls[1], {
    tool: 'crm_record_create',
    args: {
      object_type: 'person', data: { full_name: 'Grace', email: 'grace@example.test' },
      reason: 'Created from Nessie Clients customer screen',
    },
  })
})

test('DeepCRM hidden record cannot become a linked customer', async () => {
  const provider = createDeepCrmCustomerProvider({
    ...scope, objectType: 'person', displayNameAttribute: 'full_name',
    call: async () => ({
      isError: true, content: [], structuredContent: { code: 'NOT_FOUND', message: 'Not found' },
    }),
  })
  assert.equal(await provider.get('hidden-record'), null)
})

test('HubSpot scopes and projects only selected contact fields', async () => {
  const calls: Array<{ url: string; auth: string | null }> = []
  const provider = createHubSpotCustomerProvider({
    ...scope,
    accessToken: 'test-token',
    now: () => new Date('2026-09-28T12:00:00Z'),
    fetchImpl: async (url, init) => {
      calls.push({
        url: String(url), auth: new Headers(init?.headers).get('authorization'),
      })
      return new Response(JSON.stringify({
        results: [{
          id: '123', updatedAt: '2026-09-27T00:00:00Z',
          properties: {
            firstname: 'Ada', lastname: 'Lovelace', company: 'Analytical Engines',
            email: 'ada@example.test', private_note: 'never project',
          },
        }],
        paging: { next: { after: 'cursor-2' } },
      }), { status: 200 })
    },
  })
  const page = await provider.list({ limit: 10 })
  assert.equal(calls[0]?.auth, 'Bearer test-token')
  assert.equal(page.nextCursor, 'cursor-2')
  assert.deepEqual(page.records[0], {
    key: { provider: 'hubspot', ...scope, recordId: '123' },
    displayName: 'Ada Lovelace', companyLabel: 'Analytical Engines',
    sourceVersion: '2026-09-27T00:00:00Z', fetchedAt: '2026-09-28T12:00:00.000Z',
  })
})

test('HubSpot account probe reads the portal identity without exposing its token', async () => {
  const portalId = await probeHubSpotPortalId({
    accessToken: 'test-token',
    fetchImpl: async (url, init) => {
      assert.equal(String(url), 'https://api.hubapi.com/integrations/v1/me')
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token')
      return new Response(JSON.stringify({ portalId: 123456 }), { status: 200 })
    },
  })
  assert.equal(portalId, '123456')
})
