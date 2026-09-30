import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import { createHubSpotSyncProvider } from '../src/services/hubspot-sync/hubspot.js'
import { createDeepCrmSyncProvider } from '../src/services/hubspot-sync/deepcrm.js'
import { HubSpotSyncError } from '../src/services/hubspot-sync/protocol.js'
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status })
const email = (properties = {}) => ({
  id: '800',
  updatedAt: '2026-09-01T10:00:00Z',
  properties: {
    hs_email_subject: 'Launch plan',
    hs_timestamp: '2021-01-01T09:00:00Z',
    hs_email_headers: '{"from":{"email":"anna@acme.test"},"to":[{"email":"alex@team.test"}]}',
    hs_email_html: '<p>Historical email</p><img src="https://tracker.example/pixel">',
    hs_email_text: 'Historical email',
    hs_attachment_ids: '101;102',
    ...properties,
  },
})
const result = (structuredContent: Record<string, unknown>): McpToolResult => ({
  content: [],
  structuredContent,
  isError: false,
})
const deepRow = {
  id: randomUUID(),
  object_type: 'activity',
  display_name: 'Email',
  version: 1,
  visibility: 'team',
  redacted_attributes: [],
  data: { kind: 'email' },
}
const attributes = (slug: string, type: string, extra = {}) => ({
  slug,
  name: slug,
  type,
  is_multi: false,
  is_required: false,
  is_unique: false,
  value_source: 'stored',
  archived_at: null,
  ...extra,
})

test('email pages project IDs and labels; a live read preserves headers, HTML and attachment references', async () => {
  const urls: string[] = []
  const provider = createHubSpotSyncProvider('test-token', async (url, init, policy) => {
    urls.push(String(url))
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-token')
    assert.deepEqual(policy, { credentialsPresent: true, maxRedirects: 0 })
    return String(url).includes('/800?')
      ? json(email())
      : json({ results: [email()], paging: { next: { after: 'next' } } })
  })
  assert.equal((await provider.list('emails', ['hs_email_text'])).nextCursor, 'next')
  assert.ok(!urls[0]!.includes('hs_email_text'), 'a page fetched every large email body')
  const record = await provider.get('emails', '800', ['hs_email_text'])
  assert.deepEqual(record?.values.hubspot_email_metadata, {
    headers: { from: { email: 'anna@acme.test' }, to: [{ email: 'alex@team.test' }] },
    html: email().properties.hs_email_html,
    attachmentIds: ['101', '102'],
  })
})
test('redacted email content, malformed headers, rate limits and missing scopes fail visibly', async () => {
  for (const properties of [
    { hs_email_headers: null },
    { hs_email_headers: '{bad' },
    {
      hs_email_html:
        'The content of this email has been redacted. To include it in the response, your app must require the sales-email-read scope.',
    },
  ]) {
    const provider = createHubSpotSyncProvider('token', async () => json(email(properties)))
    await assert.rejects(provider.get('emails', '800', []), HubSpotSyncError)
  }
  for (const [status, code] of [
    [429, 'HUBSPOT_RATE_LIMITED'],
    [403, 'HUBSPOT_SCOPE_REQUIRED'],
    [401, 'HUBSPOT_RECONNECT_REQUIRED'],
  ] as const) {
    const provider = createHubSpotSyncProvider('token', async () => json({}, status))
    await assert.rejects(
      provider.list('companies', []),
      (e: unknown) => e instanceof HubSpotSyncError && e.code === code,
    )
  }
})
test('HubSpot customer creates use a unique external ID and historical email creates never send mail', async () => {
  const calls: Array<{ path: string; method: string; body: Record<string, unknown> }> = []
  let writes = 0
  const provider = createHubSpotSyncProvider(
    'token',
    async (url, init) => {
      const path = new URL(String(url)).pathname,
        method = init?.method ?? 'GET'
      calls.push({ path, method, body: JSON.parse(String(init?.body ?? '{}')) })
      if (path.endsWith('/batch/upsert'))
        return json({ results: [{ id: '10', updatedAt: '1', properties: { name: 'Acme' } }] })
      if (path.endsWith('/companies/10'))
        return json({ id: '10', updatedAt: '1', properties: { name: 'Acme' } })
      return json(email())
    },
    async () => {
      writes += 1
    },
  )
  await provider.create('companies', { name: 'Acme' }, 'deepcrm-id', 'operation', [])
  assert.deepEqual(calls[0]!.body, {
    inputs: [
      {
        id: 'deepcrm-id',
        idProperty: 'nessie_deepcrm_id',
        properties: { name: 'Acme', nessie_deepcrm_id: 'deepcrm-id' },
      },
    ],
  })
  await provider.create(
    'emails',
    {
      hs_timestamp: '2021-01-01T09:00:00Z',
      hs_email_subject: 'Launch',
      hubspot_email_metadata: {
        headers: { from: { email: 'anna@acme.test' } },
        html: '<p>History</p>',
        attachmentIds: ['102'],
      },
    },
    'deep-email',
    'operation',
    [{ group: 'companies', id: '10' }],
  )
  const create = calls.find((call) => call.method === 'POST' && call.path.endsWith('/emails'))!
  assert.deepEqual(create.body.properties, {
    hs_timestamp: '2021-01-01T09:00:00Z',
    hs_email_subject: 'Launch',
    hs_email_headers: '{"from":{"email":"anna@acme.test"}}',
    hs_email_html: '<p>History</p>',
    hs_attachment_ids: '102',
  })
  assert.equal(writes, 2)
  assert.ok(
    calls.every((call) => call.path.startsWith('/crm/')),
    'an email delivery endpoint was called',
  )
})
test('a pipeline stage carries its owning pipeline and unknown stages are refused before writes', async () => {
  const writes: unknown[] = []
  const provider = createHubSpotSyncProvider('token', async (url, init) => {
    const path = new URL(String(url)).pathname
    if (path.includes('/pipelines/'))
      return json({ results: [{ id: 'p1', label: 'Sales', stages: [{ id: 's1', label: 'Qualified' }] }] })
    if (init?.method === 'POST') {
      writes.push(JSON.parse(String(init.body)))
      return json({ results: [{ id: '20', updatedAt: '1', properties: {} }] })
    }
    return json({
      id: '20',
      updatedAt: '1',
      properties: { dealname: 'Launch', dealstage: 's1', pipeline: 'p1' },
    })
  })
  await provider.create('deals', { dealname: 'Launch', dealstage: 's1' }, 'deep-deal', 'op', [])
  assert.equal(
    (writes[0] as { inputs: Array<{ properties: Record<string, string> }> }).inputs[0]!.properties.pipeline,
    'p1',
  )
  await assert.rejects(provider.create('deals', { dealstage: 's2' }, 'another', 'op2', []), HubSpotSyncError)
  assert.equal(writes.length, 1)
})
test('DeepCRM email imports call the activity API with historical date and replay-safe reference', async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  const provider = createDeepCrmSyncProvider(async (tool, args) => {
    calls.push({ tool, args })
    return result({ record: { ...deepRow, version: tool === 'crm_record_update' ? 2 : 1 } })
  })
  const customer = randomUUID()
  await provider.create(
    'emails',
    {
      occurred_at: '2021-01-01T09:00:00Z',
      subject: 'Launch',
      body: 'Old email',
      hubspot_email_metadata: {
        headers: { messageId: '<old>' },
        html: '<p>Old email</p>',
        attachmentIds: ['102'],
      },
    },
    'hubspot:123:emails:800',
    'historical-operation',
    [{ group: 'contacts', id: customer }],
  )
  assert.deepEqual(calls[0], {
    tool: 'crm_activity_log',
    args: {
      kind: 'email',
      occurred_at: '2021-01-01T09:00:00Z',
      subject: 'Launch',
      body: 'Old email',
      about: [customer],
      external_ref: 'hubspot:123:emails:800',
      reason: 'HubSpot sync requested and reviewed in Nessie settings',
      idempotency_key: 'historical-operation',
    },
  })
  assert.equal(calls[1]!.tool, 'crm_record_update')
  assert.equal(calls[1]!.args.expected_version, 1)
  assert.ok(calls.every((call) => call.tool.startsWith('crm_')))
})
test('preparing fields respects actual attribute schemas and provider approval refusals', async () => {
  const writes: Record<string, unknown>[] = []
  const provider = createDeepCrmSyncProvider(async (tool, args) => {
    if (tool === 'crm_schema_get')
      return result({
        attributes: [attributes('external_ref', 'text', { is_unique: true })],
        relation_types: [],
      })
    writes.push(args)
    return result({})
  })
  await provider.prepareReference('emails')
  assert.equal(writes[0]!.type, 'json')
  assert.ok(
    !('reason' in writes[0]!) && !('idempotency_key' in writes[0]!),
    'unsupported schema arguments were sent',
  )
  const refused = createDeepCrmSyncProvider(async () => ({
    isError: true,
    content: [],
    structuredContent: { code: 'APPROVAL_REQUIRED' },
  }))
  await assert.rejects(
    refused.prepareReference('emails'),
    (e: unknown) => e instanceof HubSpotSyncError && e.code === 'DEEPCRM_APPROVAL_REQUIRED',
  )
})
test('DeepCRM relationships never replace existing cardinality edges; new assertions carry links atomically', async () => {
  const id = randomUUID(),
    company = randomUUID(),
    tools: string[] = []
  const provider = createDeepCrmSyncProvider(async (tool, args) => {
    tools.push(tool)
    if (tool === 'crm_schema_get')
      return result({
        attributes: [],
        relation_types: [
          {
            slug: 'person_works_at',
            direction: 'from',
            other_object_type: 'company',
            cardinality: 'many_to_one',
          },
        ],
      })
    if (tool === 'crm_links_list') return result({ links: [], next_cursor: null })
    if (tool === 'crm_record_assert') {
      assert.deepEqual(args.links, [{ relation_type: 'person_works_at', to_record_id: company }])
      return result({
        record: {
          ...deepRow,
          id,
          object_type: 'person',
          data: { name: { first: 'Anna', last: 'Nováková' } },
        },
        created: true,
      })
    }
    throw new Error(`Unexpected tool ${tool}`)
  })
  await assert.rejects(
    provider.link({ group: 'contacts', id }, { group: 'companies', id: company }),
    (e: unknown) => e instanceof HubSpotSyncError && e.code === 'RELATION_REVIEW_IN_DEEPCRM_REQUIRED',
  )
  assert.ok(!tools.includes('crm_link'))
  await provider.create(
    'contacts',
    { name: { first: 'Anna', last: 'Nováková' } },
    'hubspot:123:contacts:20',
    'op',
    [{ group: 'companies', id: company }],
  )
})
test('an exact DeepCRM ID must belong to the selected object group and activity kind', async () => {
  const provider = createDeepCrmSyncProvider(async () => result({ record: deepRow }))
  const mismatch = (error: unknown) =>
    error instanceof HubSpotSyncError && error.code === 'RECORD_KIND_MISMATCH'
  await assert.rejects(provider.get('companies', deepRow.id, []), mismatch)
  await assert.rejects(provider.get('calls', deepRow.id, []), mismatch)
  assert.equal((await provider.get('emails', deepRow.id, []))?.id, deepRow.id)
})
