import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { McpToolResult } from '@nessie/mcp-client'

import { normaliseCrmPhone } from '@nessie/team-admin'
import { CustomerProviderError } from '@nessie/team-admin'
import {
  createDeepCrmCustomerProvider, DeepCrmMappingError, prepareDeepCrmCustomerScope,
} from '@nessie/team-admin'
import { createHubSpotCustomerProvider, probeHubSpotPortalId } from '@nessie/team-admin'

const scope = { orgId: 'uoa-org-1', teamId: 'uoa-team-1' }

type SchemaAttribute = { slug: string; type: string; is_multi?: boolean; archived_at?: string | null }

/** `crm_schema_get { object_type }` as DeepCRM presents one object type. */
const schemaResult = (attributes: SchemaAttribute[]): McpToolResult => ({
  isError: false,
  content: [],
  structuredContent: {
    slug: 'person',
    attributes: attributes.map((row) => ({ is_multi: false, archived_at: null, ...row })),
  },
})

const recordResult = (displayName: string): McpToolResult => ({
  isError: false, content: [], structuredContent: { record: { id: 'record-9', display_name: displayName, version: 1 } },
})

/** A DeepCRM whose customer object has `attributes`, recording every tool call. */
const deepCrmWithSchema = (attributes: SchemaAttribute[], mapping: {
  displayNameAttribute: string
  emailAttribute?: string
}) => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  const provider = createDeepCrmCustomerProvider({
    ...scope, objectType: 'person', ...mapping,
    call: async (tool, args) => {
      calls.push({ tool, args })
      return tool === 'crm_schema_get' ? schemaResult(attributes) : recordResult('Grace Hopper')
    },
  })
  const created = () => calls.find((call) => call.tool === 'crm_record_create')?.args.data
  return { calls, created, provider }
}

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
      if (tool === 'crm_schema_get') {
        return schemaResult([{ slug: 'full_name', type: 'text' }, { slug: 'email', type: 'email' }])
      }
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
  assert.deepEqual(calls[1], { tool: 'crm_schema_get', args: { object_type: 'person' } })
  assert.deepEqual(calls[2], {
    tool: 'crm_record_create',
    args: {
      object_type: 'person', data: { full_name: 'Grace', email: 'grace@example.test' },
      reason: 'Created from Nessie Clients customer screen',
    },
  })
})

test('DeepCRM standard template gets a personal name object and an email list', async () => {
  // DeepCRM's standard CRM template: `person.name` is `personal_name`, which
  // accepts only `{ first?, last?, full? }`, and `person.emails` is multi.
  const deepCrm = deepCrmWithSchema([
    { slug: 'name', type: 'personal_name' },
    { slug: 'emails', type: 'email', is_multi: true },
    { slug: 'job_title', type: 'text' },
  ], { displayNameAttribute: 'name', emailAttribute: 'emails' })
  const created = await deepCrm.provider.create({ displayName: 'Grace Hopper', email: 'grace@example.test' })
  assert.deepEqual(deepCrm.created(), {
    name: { full: 'Grace Hopper' },
    emails: ['grace@example.test'],
  })
  assert.equal(created.displayName, 'Grace Hopper')
})

test('DeepCRM plain text attributes are written as strings', async () => {
  const deepCrm = deepCrmWithSchema([
    { slug: 'full_name', type: 'text' },
    { slug: 'work_email', type: 'email' },
  ], { displayNameAttribute: 'full_name', emailAttribute: 'work_email' })
  await deepCrm.provider.create({ displayName: 'Ada Lovelace', email: 'ada@example.test' })
  assert.deepEqual(deepCrm.created(), { full_name: 'Ada Lovelace', work_email: 'ada@example.test' })
})

test('DeepCRM create leaves the email out when none was given', async () => {
  const deepCrm = deepCrmWithSchema([
    { slug: 'name', type: 'personal_name' },
    { slug: 'emails', type: 'email', is_multi: true },
  ], { displayNameAttribute: 'name', emailAttribute: 'emails' })
  await deepCrm.provider.create({ displayName: 'Grace Hopper' })
  assert.deepEqual(deepCrm.created(), { name: { full: 'Grace Hopper' } })
})

test('DeepCRM create refuses a mapping to an archived or missing attribute before writing', async () => {
  for (const attributes of [
    [{ slug: 'name', type: 'personal_name', archived_at: '2026-09-01T00:00:00.000Z' }],
    [{ slug: 'full_name', type: 'text' }],
  ]) {
    const deepCrm = deepCrmWithSchema(attributes, { displayNameAttribute: 'name' })
    await assert.rejects(
      deepCrm.provider.create({ displayName: 'Grace Hopper' }),
      (error: unknown) => error instanceof CustomerProviderError && error.code === 'UPSTREAM_ERROR'
        && error.message.includes('"name"'),
    )
    assert.equal(deepCrm.created(), undefined, 'a refused mapping still wrote a record')
  }
})

test('DeepCRM create refuses a schema answer it cannot read', async () => {
  const tools: string[] = []
  const provider = createDeepCrmCustomerProvider({
    ...scope, objectType: 'person', displayNameAttribute: 'name',
    call: async (tool) => {
      tools.push(tool)
      return tool === 'crm_schema_get'
        ? { isError: false, content: [], structuredContent: { slug: 'person' } }
        : recordResult('Grace Hopper')
    },
  })
  await assert.rejects(
    provider.create({ displayName: 'Grace Hopper' }),
    (error: unknown) => error instanceof CustomerProviderError && error.code === 'INVALID_RESPONSE',
  )
  assert.deepEqual(tools, ['crm_schema_get'], 'a create went ahead without a readable schema')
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
    emails: ['ada@example.test'], phones: [],
    // No nessie_marketing_consent property yet: the person has not confirmed marketing.
    marketingConsent: { at: null, source: null, state: 'not_confirmed' },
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

// Contact identities (docs/plans/2026-09-28-comms/contact-identities/api.md §1,
// merge.md §4). No live portal or DeepCRM instance is touched: HubSpot's search
// filter names and merge path are asserted against this stub and must be
// confirmed against a real portal before the first pilot merge.

test('a CRM phone is compared in E.164 and never given a country', () => {
  assert.equal(normaliseCrmPhone('+420 777 123 456'), '+420777123456')
  assert.equal(normaliseCrmPhone('00420 (777) 123-456'), '+420777123456')
  assert.equal(normaliseCrmPhone('+1.555.010.9999'), '+15550109999')
  assert.equal(normaliseCrmPhone('777 123 456'), null, 'no country code, no guess')
  assert.equal(normaliseCrmPhone('call me'), null)
})

const hubSpot = (answer: (url: string, body: unknown) => unknown) => {
  const calls: Array<{ url: string; method: string; body: unknown }> = []
  const provider = createHubSpotCustomerProvider({
    ...scope,
    accessToken: 'test-token',
    now: () => new Date('2026-09-28T12:00:00Z'),
    fetchImpl: async (url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined
      calls.push({ url: String(url), method: init?.method ?? 'GET', body })
      return new Response(JSON.stringify(answer(String(url), body)), { status: 200 })
    },
  })
  return { calls, provider }
}

const hubSpotContact = (id: string, properties: Record<string, string | null>) => ({ id, properties })

test('HubSpot finds a person by email or phone with exact filters and normalises what it returns', async () => {
  const { calls, provider } = hubSpot(() => ({ results: [
    hubSpotContact('1', { firstname: 'Jana', lastname: 'Nováková', email: 'Jana@Example.cz', phone: '+420 777 123 456' }),
    hubSpotContact('2', { firstname: 'Other', email: 'other@example.cz', mobilephone: '+420777999999' }),
  ] }))
  const byEmail = await provider.findByIdentity({ email: 'jana@example.cz' })
  assert.deepEqual(byEmail.map((record) => record.key.recordId), ['1'])
  assert.deepEqual(byEmail[0]!.emails, ['jana@example.cz'])
  assert.deepEqual(byEmail[0]!.phones, ['+420777123456'])
  assert.equal(calls[0]!.url, 'https://api.hubapi.com/crm/objects/2026-09/contacts/search')
  assert.deepEqual((calls[0]!.body as { filterGroups: unknown }).filterGroups, [
    { filters: [{ propertyName: 'email', operator: 'EQ', value: 'jana@example.cz' }] },
  ])
  const byPhone = await provider.findByIdentity({ phone: '+420777123456' })
  assert.deepEqual(byPhone.map((record) => record.key.recordId), ['1'])
  assert.deepEqual((calls[1]!.body as { filterGroups: unknown }).filterGroups, [
    { filters: [{ propertyName: 'phone', operator: 'EQ', value: '+420777123456' }] },
    { filters: [{ propertyName: 'mobilephone', operator: 'EQ', value: '+420777123456' }] },
  ])
  assert.equal((calls[1]!.body as { limit: number }).limit, 10)
})

test('an email search hit with hidden email cannot certify that the address is new', async () => {
  const hubspot = createHubSpotCustomerProvider({ ...scope, accessToken: 'test',
    fetchImpl: async () => new Response(JSON.stringify({ results: [
      hubSpotContact('hidden', { firstname: 'Hidden', email: null }),
    ] }), { status: 200 }) })
  await assert.rejects(hubspot.findByIdentity({ email: 'hidden@example.test' }),
    { code: 'UNAVAILABLE' })
  const deepcrm = deepCrmAnswering(() => ok({ records: [{ id: 'hidden',
    display_name: 'Hidden', data: {}, redacted_attributes: ['emails'] }] }))
  await assert.rejects(deepcrm.provider.findByIdentity({ email: 'hidden@example.test' }),
    { code: 'UNAVAILABLE' })
})

test('HubSpot merges into the kept contact, cannot unmerge, and pages a lifecycle stage', async () => {
  const { calls, provider } = hubSpot((url) => url.endsWith('/merge')
    ? hubSpotContact('kept', { firstname: 'Jana' })
    : { total: 42, results: [hubSpotContact('7', { firstname: 'Lead' })], paging: { next: { after: 'c2' } } })
  assert.deepEqual(await provider.mergeRecords({ survivorId: 'kept', mergedId: 'gone', reason: 'r' }),
    { state: 'done', ref: 'kept' })
  assert.deepEqual(calls[0], {
    url: 'https://api.hubapi.com/crm/objects/2026-09/contacts/merge',
    method: 'POST',
    body: { primaryObjectId: 'kept', objectIdToMerge: 'gone' },
  })
  assert.equal(await provider.unmergeRecords({ ref: 'kept', reason: 'r' }), null)
  const stage = await provider.listByLifecycle({ stage: 'lead', limit: 25 })
  assert.equal(stage.total, 42)
  assert.equal(stage.nextCursor, 'c2')
  assert.deepEqual((calls[1]!.body as { filterGroups: unknown }).filterGroups, [
    { filters: [{ propertyName: 'lifecyclestage', operator: 'EQ', value: 'lead' }] },
  ])
})

const deepCrmAnswering = (answer: (tool: string, args: Record<string, unknown>) => McpToolResult, phone = true) => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  const provider = createDeepCrmCustomerProvider({
    ...scope, objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails',
    ...(phone ? { phoneAttribute: 'phones' } : {}),
    call: async (tool, args) => {
      calls.push({ tool, args })
      if (tool === 'crm_schema_get') return ok({ attributes: [
        { slug: 'emails', type: 'email', is_multi: true },
        { slug: 'phones', type: 'phone', is_multi: false },
      ] })
      return answer(tool, args)
    },
  })
  return { calls, provider }
}

const ok = (structuredContent: Record<string, unknown>): McpToolResult =>
  ({ isError: false, content: [], structuredContent })
const refused = (code: string): McpToolResult =>
  ({ isError: true, content: [], structuredContent: { code, message: code } })

test('DeepCRM finds by its mapped attributes and skips phone evidence without a phone attribute', async () => {
  const record = {
    id: 'rec-1', display_name: 'Jana Nováková',
    data: { emails: [{ value: 'JANA@example.cz' }], phones: ['+420 777 123 456'] },
  }
  const { calls, provider } = deepCrmAnswering(() => ok({ records: [record] }))
  const found = await provider.findByIdentity({ phone: '+420777123456' })
  assert.deepEqual(found.map((row) => [row.key.recordId, row.emails, row.phones]),
    [['rec-1', ['jana@example.cz'], ['+420777123456']]])
  assert.deepEqual(calls[0], { tool: 'crm_schema_get', args: { object_type: 'person' } })
  assert.deepEqual(calls[1], { tool: 'crm_records_query', args: {
    object_type: 'person', filter: { attribute: 'phones', op: 'eq', value: '+420777123456' }, limit: 10,
  } })
  assert.equal((await provider.findByIdentity({ email: 'jana@example.cz' }))[0]?.key.recordId, 'rec-1')
  assert.deepEqual(calls[3], { tool: 'crm_records_query', args: {
    object_type: 'person', filter: { attribute: 'emails', op: 'contains', value: 'jana@example.cz' }, limit: 10,
  } })
  const unmapped = deepCrmAnswering(() => ok({ records: [record] }), false)
  assert.deepEqual(await unmapped.provider.findByIdentity({ phone: '+420777123456' }), [])
  assert.equal(unmapped.calls.length, 0, 'an unset mapping asks nothing')
})

test('DeepCRM merge answers approval, denial and success, and unmerge reports conflicts', async () => {
  const outcomes: Array<[McpToolResult, unknown]> = [
    [refused('APPROVAL_REQUIRED'), { state: 'approval_required' }],
    [ok({ resultType: 'input_required' }), { state: 'approval_required' }],
    [refused('POLICY_DENIED'), { state: 'denied' }],
    [ok({ merge_change_id: 'change-1', record: {} }), { state: 'done', ref: 'change-1' }],
  ]
  for (const [answer, expected] of outcomes) {
    const { calls, provider } = deepCrmAnswering(() => answer)
    const outcome = await provider.mergeRecords({ survivorId: 'keep', mergedId: 'drop', reason: 'Merged' })
    assert.deepEqual({ state: outcome.state, ...('ref' in outcome ? { ref: outcome.ref } : {}) }, expected)
    assert.deepEqual(calls[0], { tool: 'crm_merge_records', args: {
      survivor_id: 'keep', merged_ids: ['drop'], reason: 'Merged',
    } })
  }
  const conflicted = deepCrmAnswering(() => ok({ restored: [], conflicts: [{ kind: 'unique_key', attribute: 'emails' }] }))
  assert.deepEqual(await conflicted.provider.unmergeRecords({ ref: 'change-1', reason: 'Undo' }), {
    state: 'conflicts', conflicts: [{ kind: 'unique_key', attribute: 'emails' }],
  })
  assert.deepEqual(conflicted.calls[0], { tool: 'crm_unmerge', args: { merge_change_id: 'change-1', reason: 'Undo' } })
  const restored = deepCrmAnswering(() => ok({ restored: ['drop'], conflicts: [] }))
  assert.deepEqual(await restored.provider.unmergeRecords({ ref: 'change-1', reason: 'Undo' }), { state: 'restored' })
})

test('DeepCRM follows a merged record to its visible survivor and hides one it cannot show', async () => {
  const survivor = deepCrmAnswering(() => ok({
    record: { id: 'survivor', display_name: 'Jana', data: {} }, redirected_from: 'old',
  }))
  assert.equal((await survivor.provider.get('old'))?.key.recordId, 'survivor')
  const hidden = deepCrmAnswering(() => refused('MERGED'))
  assert.equal(await hidden.provider.get('old'), null)
})

const toolError = (code: string): McpToolResult => ({
  isError: true, content: [], structuredContent: { code, message: code, next: 'fix_input' },
})

/**
 * A fresh team's DeepCRM: only the `system` template until `standard_crm` is
 * applied, after which `person` exists with its template attributes.
 */
const freshDeepCrm = (applyAnswer: McpToolResult = {
  isError: false, content: [], structuredContent: { added: { object_types: 3 } },
}) => {
  const calls: string[] = []
  let applied = false
  const call = async (tool: string): Promise<McpToolResult> => {
    calls.push(tool)
    if (tool === 'crm_template_apply') {
      applied = !applyAnswer.isError
      return applyAnswer
    }
    return applied
      ? schemaResult([{ slug: 'name', type: 'personal_name' }, { slug: 'emails', type: 'email', is_multi: true }])
      : toolError('UNKNOWN_OBJECT_TYPE')
  }
  return { calls, call }
}

test('choosing DeepCRM sets up a fresh team with the standard CRM template', async () => {
  const crm = freshDeepCrm()
  const result = await prepareDeepCrmCustomerScope({
    objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails', call: crm.call,
  })
  assert.deepEqual(result, { templateApplied: true })
  assert.deepEqual(crm.calls, ['crm_schema_get', 'crm_template_apply', 'crm_schema_get'])
})

test('a team already on the template is only checked, never re-templated', async () => {
  const calls: string[] = []
  const result = await prepareDeepCrmCustomerScope({
    objectType: 'person', displayNameAttribute: 'name',
    call: async (tool) => {
      calls.push(tool)
      return schemaResult([{ slug: 'name', type: 'personal_name' }])
    },
  })
  assert.deepEqual(result, { templateApplied: false })
  assert.deepEqual(calls, ['crm_schema_get'])
})

test('a mapping the team\'s DeepCRM does not hold is refused on the field it names', async () => {
  const crm = freshDeepCrm()
  await assert.rejects(
    prepareDeepCrmCustomerScope({ objectType: 'lead', displayNameAttribute: 'name', call: crm.call }),
    (error: unknown) => error instanceof DeepCrmMappingError && error.fields.join() === 'objectType',
  )
  assert.deepEqual(crm.calls, ['crm_schema_get'], 'a custom object type is never invented from the template')
  await assert.rejects(
    prepareDeepCrmCustomerScope({
      objectType: 'person', displayNameAttribute: 'full_name', emailAttribute: 'work_email', call: freshDeepCrm().call,
    }),
    (error: unknown) => error instanceof DeepCrmMappingError
      && error.fields.join() === 'displayNameAttribute,emailAttribute',
  )
})

test('a member DeepCRM will not let define schema is told who can set it up', async () => {
  const crm = freshDeepCrm(toolError('POLICY_DENIED'))
  await assert.rejects(
    prepareDeepCrmCustomerScope({ objectType: 'person', displayNameAttribute: 'name', call: crm.call }),
    (error: unknown) => error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED',
  )
})
