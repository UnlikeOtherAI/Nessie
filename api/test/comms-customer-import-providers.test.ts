import assert from 'node:assert/strict'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import { createDeepCrmImportProvider, deepCrmImportProperties } from '../src/services/comms/deepcrm-import.js'
import { createHubSpotImportProvider, hubSpotImportProperties } from '../src/services/comms/hubspot-import.js'
import { createHubSpotCustomerProvider } from '../src/services/comms/hubspot-customer.js'
import { CustomerProviderError } from '../src/services/comms/customer-provider.js'
import { CustomerImportWriteError } from '../src/services/comms/customer-import/write-errors.js'

const result = (structuredContent: Record<string, unknown>, extra: Partial<McpToolResult> = {}): McpToolResult =>
  ({ content: [], isError: false, structuredContent, ...extra })
const config = { orgId: 'org', teamId: 'team', objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'emails' }
const attribute = (slug: string, type = 'text', extra: Record<string, unknown> = {}) =>
  ({ slug, name: slug, type, value_source: 'stored', is_multi: false, is_required: false, archived_at: null, config: {}, ...extra })
const schema = () => ({ attributes: [attribute('name', 'personal_name'), attribute('emails', 'email', { is_multi: true }),
  attribute('read_only', 'text', { value_source: 'derived' }), attribute('defaulted', 'number', { default_value: 9, is_required: true }),
  attribute('unknown_source', 'text', { value_source: undefined }), attribute('unsupported', 'relation')] })

test('DeepCRM live properties use actual stored source, name/default/multi/enum and fingerprint semantics', () => {
  const live = deepCrmImportProperties({ attributes: [...schema().attributes,
    attribute('stage', 'select', { config: { options: [{ id: 'lead', label: 'Lead' }, { id: 'old', label: 'Old', archived: true }] } })] }, config)
  assert.equal(live.properties.find((property) => property.key === 'name')?.isName, true)
  assert.equal(live.properties.find((property) => property.key === 'defaulted')?.hasDefault, true)
  assert.equal(live.properties.find((property) => property.key === 'emails')?.multi, true)
  assert.equal(live.properties.find((property) => property.key === 'emails')?.identity, 'email')
  for (const key of ['read_only', 'unknown_source', 'unsupported']) assert.equal(live.properties.find((property) => property.key === key)?.writable, false)
  assert.deepEqual(live.properties.find((property) => property.key === 'stage')?.options, [{ value: 'lead', label: 'Lead' }])
  const changed = deepCrmImportProperties({ attributes: [attribute('defaulted', 'number', { default_value: 10, is_required: true })] }, config)
  assert.notEqual(changed.properties[0]?.fingerprint, live.properties.find((property) => property.key === 'defaulted')?.fingerprint)
})

test('DeepCRM property creation uses official attribute definition and names approval/input/tier refusal', async () => {
  const calls: unknown[] = []
  const provider = createDeepCrmImportProvider({ ...config, call: async (tool, args) => {
    calls.push({ tool, args }); return result({ slug: 'custom', type: 'text' })
  } })
  assert.deepEqual(await provider.defineTextProperty({ key: 'custom', label: 'Custom label' }), { state: 'done' })
  const call = calls[0] as { tool: string; args: Record<string, unknown> }
  assert.equal(call.tool, 'crm_attribute_define'); assert.equal(call.args.object_type, 'person')
  assert.deepEqual(call.args.config, { type: 'text', maxLength: 4000 })
  for (const [wire, state] of [[result({}, { resultType: 'input_required' }), 'input_required'],
    [result({ code: 'APPROVAL_REQUIRED' }, { isError: true }), 'approval_required'],
    [result({ code: 'TIER_DENIED' }, { isError: true }), 'denied']] as const) {
    const refused = createDeepCrmImportProvider({ ...config, call: async () => wire })
    assert.equal((await refused.defineTextProperty({ key: 'custom', label: 'Label' })).state, state)
  }
})

test('DeepCRM typed values and per-row key reach create verb unchanged', async () => {
  const values = { name: { full: 'Zoë' }, emails: ['z@example.test'], defaulted: 4 }
  const provider = createDeepCrmImportProvider({ ...config, call: async (tool, args) => {
    assert.equal(tool, 'crm_record_create'); assert.deepEqual(args.data, values); assert.equal(args.idempotency_key, 'stable-key')
    return result({ record: { id: 'saved' } })
  } })
  assert.deepEqual(await provider.createRecord({ values, idempotencyKey: 'stable-key' }),
    { provider: 'deepcrm', orgId: 'org', teamId: 'team', recordId: 'saved' })
})

for (const [wire, definite, code] of [
  [result({ code: 'INTERNAL' }, { isError: true }), false, 'WRITE_UNCERTAIN'],
  [result({ code: 'UNKNOWN_FUTURE_CODE' }, { isError: true }), false, 'WRITE_UNCERTAIN'],
  [result({}, { isError: true }), false, 'WRITE_UNCERTAIN'],
  [result({}, { resultType: 'input_required' }), true, 'CRM_INPUT_REQUIRED'],
  [result({ code: 'POLICY_DENIED' }, { isError: true }), true, 'CRM_CREATE_REFUSED'],
  [result({ code: 'DUPLICATE_FOUND' }, { isError: true }), true, 'CRM_DUPLICATE'],
] as const) {
  test(`DeepCRM classifies ${wire.structuredContent?.code ?? wire.resultType ?? 'missing code'} without exposing provider payload`, async () => {
    const provider = createDeepCrmImportProvider({ ...config, call: async () => wire })
    await assert.rejects(provider.createRecord({ values: {}, idempotencyKey: 'stable' }), (error: unknown) =>
      error instanceof CustomerImportWriteError && error.definite === definite && error.code === code)
  })
}

test('live DeepCRM field projection verifies object type and respects provider redaction', async () => {
  let objectType = 'person'
  const provider = createDeepCrmImportProvider({ ...config, call: async (tool) => tool === 'crm_schema_get' ? result(schema())
    : result({ record: { object_type: objectType, data: { name: { full: 'Zoë' }, emails: ['secret@example.test'], read_only: 'visible' }, redacted_attributes: ['emails'] } }) })
  const fields = await provider.readFields!('saved')
  assert.deepEqual(fields.map((field) => field.key), ['name', 'read_only'])
  assert.deepEqual(fields[0]?.values, ['Zoë'])
  objectType = 'company'
  await assert.rejects(provider.readFields!('saved'), (error: unknown) => error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED')
})

const hubProperty = (name: string, type = 'string', extra: Record<string, unknown> = {}) =>
  ({ name, label: name, type, fieldType: 'text', options: [], modificationMetadata: { readOnlyValue: false }, ...extra })
test('HubSpot schema rejects calculated/external/read-only values and uses current option labels', () => {
  const live = hubSpotImportProperties({ results: [hubProperty('firstname'), hubProperty('email'),
    hubProperty('computed', 'number', { calculated: true }), hubProperty('external', 'enumeration', { externalOptions: true }),
    hubProperty('readonly', 'string', { modificationMetadata: { readOnlyValue: true } }),
    hubProperty('tags', 'enumeration', { fieldType: 'checkbox', options: [{ value: 'a', label: 'Alpha' }, { value: 'old', label: 'Old', hidden: true }] })] })
  assert.equal(live.properties[0]?.isName, true)
  for (const key of ['computed', 'external', 'readonly']) assert.equal(live.properties.find((property) => property.key === key)?.writable, false)
  assert.deepEqual(live.properties.find((property) => property.key === 'tags')?.options, [{ value: 'a', label: 'Alpha' }])
})

test('HubSpot creates text properties in a live group and serializes typed row values', async () => {
  const calls: Array<{ url: string; method?: string; body?: unknown }> = []
  const provider = createHubSpotImportProvider({ orgId: 'org', teamId: 'team', request: async (url, method, body) => {
    calls.push({ url: url.href, method, body })
    if (url.pathname.endsWith('/groups')) return { results: [{ name: 'contactinformation' }] }
    return url.pathname.includes('/properties/') ? { name: 'custom', type: 'string' } : { id: 'saved' }
  } })
  await provider.defineTextProperty({ key: 'custom', label: 'Custom' })
  assert.deepEqual((calls[1]?.body as Record<string, unknown>).groupName, 'contactinformation')
  await provider.createRecord({ values: { firstname: 'Zoë', active: true, number: 9, tags: ['a', 'b'] }, idempotencyKey: 'unused' })
  assert.deepEqual(calls[2]?.body, { associations: [], properties: { firstname: 'Zoë', active: 'true', number: '9', tags: 'a;b' } })
})

test('HubSpot pre-write property-group failures are definite and no POST was attempted', async () => {
  for (const kind of ['permission', 'unavailable', 'missing-group']) {
    let calls = 0
    const provider = createHubSpotImportProvider({ orgId: 'org', teamId: 'team', request: async (url, method) => {
      calls++; assert.equal(method, undefined); assert.ok(url.pathname.endsWith('/groups'))
      if (kind === 'permission') throw new CustomerProviderError('UNAUTHORIZED', 'private upstream text', 403)
      if (kind === 'unavailable') throw new CustomerProviderError('UNAVAILABLE', 'private transport text')
      return { results: [] }
    } })
    const outcome = await provider.defineTextProperty({ key: 'custom', label: 'Custom' })
    assert.equal(outcome.state, kind === 'permission' ? 'denied' : 'blocked')
    assert.equal('code' in outcome ? outcome.code : null, kind === 'permission' ? 'CRM_PROPERTY_DENIED' : 'CRM_PROPERTY_UNAVAILABLE')
    assert.equal(calls, 1)
  }
})

for (const status of [400, 403, 409, 500]) {
  test(`HubSpot ${status} ${status < 500 ? 'proves refusal' : 'stays uncertain'}`, async () => {
    const provider = createHubSpotImportProvider({ orgId: 'org', teamId: 'team', request: async () => {
      throw new CustomerProviderError(status === 403 ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR', 'private payload', status)
    } })
    await assert.rejects(provider.createRecord({ values: {}, idempotencyKey: 'stable' }), (error: unknown) =>
      error instanceof CustomerImportWriteError && error.definite === (status < 500)
      && error.code === (status === 409 ? 'CRM_DUPLICATE' : status < 500 ? 'CRM_CREATE_REFUSED' : 'WRITE_UNCERTAIN'))
  })
}

test('the shared HubSpot transport preserves definite import refusals and uncertain server errors', async () => {
  for (const status of [400, 403, 409, 500]) {
    const provider = createHubSpotCustomerProvider({
      orgId: 'org', teamId: 'team', accessToken: 'fixture-key',
      fetchImpl: async (url, init) => {
        assert.equal(new URL(String(url)).origin, 'https://api.hubapi.com')
        assert.equal(init?.method, 'POST')
        return new Response('{}', { status })
      },
    })
    assert.ok(provider.import)
    await assert.rejects(provider.import.createRecord({ values: {}, idempotencyKey: 'stable' }),
      (error: unknown) => error instanceof CustomerImportWriteError
        && error.definite === (status < 500)
        && error.code === (status === 409 ? 'CRM_DUPLICATE' : status < 500 ? 'CRM_CREATE_REFUSED' : 'WRITE_UNCERTAIN'))
  }
})
