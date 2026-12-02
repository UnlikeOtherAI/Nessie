import assert from 'node:assert/strict'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import type { CrmFieldDefinition } from '@nessie/schemas'
import { createDeepCrmRecordProvider } from '../src/services/comms/crm-records/deepcrm.js'
import { crmEmailHasGlobalUniqueness } from '../src/services/comms/crm-records/service.js'
import { createHubSpotRecordProvider } from '../src/services/comms/crm-records/hubspot.js'
import { validateCrmValues } from '../src/services/comms/crm-records/provider.js'
import { CustomerProviderError } from '@nessie/team-admin'
import { clientOpeningHoursJsonSchema } from '../src/services/comms/crm-records/profile-definitions.js'

const ok = (structuredContent: unknown): McpToolResult => ({ content: [], structuredContent })

const attribute = (slug: string, type = 'text', extra: Record<string, unknown> = {}) => ({
  slug,
  name: slug,
  type,
  description: '',
  value_source: 'stored',
  config: {},
  archived_at: null,
  ...extra,
})
const schema = (slug = 'company') => ({
  id: 'object-' + slug,
  slug,
  primary_attribute: 'name',
  archived_at: null,
  attributes: [
    attribute('name', 'text', { is_required: true, is_system: true }),
    attribute('income', 'number'),
    attribute('secret'),
    attribute('score', 'number', { value_source: 'formula' }),
    attribute('choices', 'select', {
      config: {
        type: 'select',
        options: [
          { id: 'open', label: 'Open', color: 'green' },
          { id: 'old', label: 'Old', archived: true, color: 'red' },
        ],
      },
    }),
  ],
})
const record = (slug = 'company') => ({
  id: 'record-1',
  object_type: slug,
  display_name: 'Harbour',
  version: 4,
  data: { name: 'Harbour', income: 42, secret: 'must-not-leak', score: 90 },
  redacted_attributes: ['secret'],
})
const field: CrmFieldDefinition = {
  key: 'choices',
  label: 'Status',
  description: 'Our choices',
  type: 'select',
  multiple: false,
  options: [
    { value: 'open', label: 'Active' },
    { value: 'new', label: 'New' },
  ],
}

test('a lost native create response reconciles with exactly the same idempotency key and arguments', async () => {
  const attempts: Record<string, unknown>[] = []
  let commits = 0
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async (tool, args) => {
      if (tool === 'crm_schema_get') return ok(schema())
      assert.equal(tool, 'crm_record_create')
      attempts.push(args)
      if (attempts.length === 1) { commits += 1; throw new CustomerProviderError('UNAVAILABLE', 'response lost') }
      return ok({ record: { id: 'original-native-id', object_type: 'company' } })
    } })
  assert.deepEqual(await provider.create({ name: 'Café z fotky' }, 'same-attempt-key'),
    { state: 'done', recordId: 'original-native-id' })
  assert.equal(commits, 1)
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  assert.equal(attempts[0]?.idempotency_key, 'same-attempt-key')
})

test('JSONB object-key order preserves exact typed Hours while a changed contract stays JSON', async () => {
  const reverseKeys = (value: unknown): unknown => Array.isArray(value) ? value.map(reverseKeys)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse()
      .map(([key, item]) => [key, reverseKeys(item)])) : value
  const shaped = schema()
  const config = { schema: reverseKeys(clientOpeningHoursJsonSchema()) }
  shaped.attributes.push(attribute('opening_hours', 'json', { config }))
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    presentations: [{ objectId: shaped.id, fieldKey: 'opening_hours', type: 'hours', multiple: false,
      model: 'opening_hours' }], call: async () => ok(shaped) })
  assert.equal((await provider.schema()).fields.find(item => item.key === 'opening_hours')?.type, 'hours')
  const changed = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    presentations: [{ objectId: shaped.id, fieldKey: 'opening_hours', type: 'hours', multiple: false,
      model: 'opening_hours' }], call: async () => ok({ ...shaped, attributes: [attribute('name'),
      attribute('opening_hours', 'json', { config: { schema: { type: 'object', additionalProperties: true } } })] }) })
  assert.equal((await changed.schema()).fields.find(item => item.key === 'opening_hours')?.type, 'json')
})

test('DeepCRM email absence needs a native unique field across hidden record ACLs', async () => {
  const shaped = schema('person')
  shaped.attributes.push(attribute('work_email', 'email', { is_unique: true }))
  const provider = createDeepCrmRecordProvider({ objectType: 'person', protectedFields: [],
    call: async (tool) => tool === 'crm_schema_get' ? ok(shaped)
      : { content: [], isError: true, structuredContent: { code: 'DUPLICATE_FOUND' } },
  })
  const live = await provider.schema()
  const email = live.fields.find((item) => item.key === 'work_email')
  assert.equal(crmEmailHasGlobalUniqueness('deepcrm', email), true)
  assert.equal(crmEmailHasGlobalUniqueness('deepcrm', { config: { nativeUnique: false } }), false)
  await assert.rejects(provider.create({ name: 'Maya', work_email: 'maya@example.test' }),
    { code: 'CRM_DUPLICATE_FOUND' }, 'a hidden existing person still blocks provider Create')
})

test('DeepCRM business schema follows the live primary attribute, protects names and preserves read-only values', async () => {
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool) => (tool === 'crm_schema_get' ? ok(schema()) : ok({ record: record() })),
  })
  const shape = await provider.schema()
  const current = await provider.get('record-1')
  assert.equal(shape.nameField, 'name')
  assert.equal(shape.fields.find((item) => item.key === 'name')?.archivable, false)
  assert.equal(shape.fields.find((item) => item.key === 'score')?.readOnly, true)
  assert.equal(current.values.secret, undefined)
  assert.equal(current.values.score, 90)
  assert.throws(() => validateCrmValues(shape, { secret: null }, current), /CRM_FIELD_NOT_WRITABLE/)
  assert.throws(() => validateCrmValues(shape, { score: 10 }, current), /CRM_FIELD_NOT_WRITABLE/)
  assert.throws(() => validateCrmValues(shape, { unknown: 'new' }, current), /CRM_FIELD_NOT_WRITABLE/)
  assert.throws(() => validateCrmValues(shape, { name: null }, current), /CRM_FIELD_REQUIRED/)
  assert.throws(() => validateCrmValues(shape, { income: 'NaN' }, current), /CRM_FIELD_VALUE_INVALID/)
  validateCrmValues(shape, { income: null }, current)
})

test('DeepCRM refuses a foreign object with the same id and missing business schemas', async () => {
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async () => ok({ record: record('deal') }),
  })
  await assert.rejects(provider.get('record-1'), /CRM_RECORD_NOT_FOUND/)
  const missing = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async () => ({ content: [], isError: true, structuredContent: { code: 'UNKNOWN_OBJECT_TYPE' } }),
  })
  await assert.rejects(missing.schema(), { status: 404, code: 'CRM_RECORD_NOT_FOUND' })
})

test('DeepCRM preserves structured names by the live field type and preserves other structured values', async () => {
  const shaped = schema()
  shaped.attributes.push(
    attribute('people', 'personal_name', { is_multi: true }),
    attribute('location', 'location'),
  )
  const stored = {
    ...record(),
    data: {
      people: [{ first: 'Casey', last: 'Morgan' }],
      location: { name: 'Main office', city: 'Bath', country: 'GB' },
    },
  }
  let written: Record<string, unknown> = {}
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool, args) => {
      if (tool === 'crm_schema_get') return ok(shaped)
      if (tool === 'crm_record_update') written = args
      return ok({ record: stored })
    },
  })
  const current = await provider.get('record-1')
  assert.deepEqual(current.values.people, stored.data.people)
  assert.deepEqual(current.values.location, stored.data.location)
  await provider.update('record-1', { people: [{ first: 'Robin', last: 'Smith' }] }, '4')
  assert.deepEqual(written.data, { people: [{ first: 'Robin', last: 'Smith' }] })
})

test('DeepCRM patches changed keys only, carries expected_version and never writes a read version implicitly', async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool, args) => {
      calls.push({ tool, args })
      return tool === 'crm_schema_get' ? ok(schema()) : ok({ record: record() })
    },
  })
  await provider.update('record-1', { income: null }, '4')
  assert.deepEqual(calls.at(-1), {
    tool: 'crm_record_update',
    args: { id: 'record-1', data: { income: null }, expected_version: 4 },
  })
  await assert.rejects(provider.update('record-1', { income: 0 }, null), /CRM_RECORD_CHANGED/)
})

test('DeepCRM directory search uses the cursor query contract at the full page limit', async () => {
  let args: Record<string, unknown> = {}
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool, input) => {
      if (tool === 'crm_schema_get') return ok(schema())
      assert.equal(tool, 'crm_records_query')
      args = input
      return ok({ records: [record()], next_cursor: 'next-page' })
    },
  })
  const page = await provider.list({ query: 'Harbour', cursor: 'after-page', limit: 100 })
  assert.deepEqual(args, {
    object_type: 'company',
    record_state: 'active',
    filter: { attribute: 'name', op: 'contains', value: 'Harbour' },
    cursor: 'after-page',
    limit: 100,
  })
  assert.equal(page.records[0]?.displayName, 'Harbour')
  assert.equal(page.nextCursor, 'next-page')
})

test('DeepCRM custom choice edits preserve provider config, option ids and archived choices', async () => {
  let args: Record<string, unknown> = {}
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool, input) => {
      if (tool === 'crm_schema_get') return ok(schema())
      args = input
      return ok({})
    },
  })
  await provider.updateField(field)
  assert.deepEqual(args.config, {
    type: 'select',
    options: [
      { id: 'open', label: 'Active', color: 'green', archived: false },
      { id: 'old', label: 'Old', color: 'red', archived: true },
      { id: 'new', label: 'New' },
    ],
  })
  assert.equal(args.attribute, 'choices')
  assert.equal(args.slug, undefined)
  assert.equal(args.recompute_keys, true, 'A choice edit must opt into the native key-recompute backfill')
  await provider.updateField(field, false)
  assert.equal(args.config, undefined, 'A label-only edit rewrote choice configuration')
  assert.equal(args.recompute_keys, undefined, 'A label-only edit requested a key-recompute backfill')
})

test('DeepCRM choice edits on an attribute with records satisfy the native key-recompute contract', async () => {
  // Mirrors DeepCRM prepareAttributeEvolution: a changed active choice set on an attribute whose
  // records hold a choice is refused with SCHEMA_CONFLICT unless the caller opts into recompute_keys.
  const referenced = new Set(['open'])
  const active = (config: unknown) => ((config as { options?: Array<{ id: string; archived?: boolean }> })
    ?.options ?? []).filter((option) => option.archived !== true).map((option) => option.id).sort().join()
  const native = schema()
  const writes: Record<string, unknown>[] = []
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async (tool, args) => {
      if (tool === 'crm_schema_get') return ok(native)
      if (tool !== 'crm_attribute_update') throw new Error(tool)
      const current = native.attributes.find((item) => item.slug === args.attribute)!
      if (args.config !== undefined && active(args.config) !== active(current.config) && referenced.size > 0
        && args.recompute_keys !== true)
        return { content: [], isError: true, structuredContent: { code: 'SCHEMA_CONFLICT',
          details: { detail: 'key_recompute_required' } } }
      writes.push(args)
      return ok({})
    } })
  // Add a choice and relabel an existing one while every existing value stays.
  assert.deepEqual(await provider.updateField({ ...field, options: [{ value: 'open', label: 'Active' },
    { value: 'new', label: 'New' }] }), { state: 'done' })
  assert.equal(writes.length, 1)
  assert.equal(writes[0]!.recompute_keys, true)
})

test('a native schema conflict is reported as a schema conflict, never a stale record', async () => {
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async (tool) => tool === 'crm_schema_get' ? ok(schema())
      : { content: [], isError: true, structuredContent: { code: 'SCHEMA_CONFLICT' } } })
  await assert.rejects(provider.updateField(field), { status: 409, code: 'CRM_SCHEMA_CONFLICT' })
  await assert.rejects(provider.defineField({ ...field, key: 'fresh' }), { status: 409, code: 'CRM_SCHEMA_CONFLICT' })
})

test('DeepCRM schema archive returns its real confirmation and relays frozen arguments', async () => {
  const calls: unknown[] = []
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool, args, continuation) => {
      calls.push({ tool, args, continuation })
      return continuation
        ? ok({ archived: true })
        : {
            content: [],
            resultType: 'input_required',
            requestState: 'opaque-state',
            inputRequests: {
              confirm: {
                method: 'elicitation/create',
                params: {
                  message: 'Hides 1 value.',
                  requestedSchema: {
                    type: 'object',
                    properties: { confirmed: { type: 'boolean' } },
                    required: ['confirmed'],
                  },
                },
              },
            },
          }
    },
  })
  const pending = await provider.archiveField('income')
  assert.equal(pending.state, 'confirmation')
  if (pending.state !== 'confirmation') return
  assert.equal(pending.requestState, 'opaque-state')
  const continuation = {
    requestState: pending.requestState,
    inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
  }
  assert.deepEqual(await provider.continue!(pending.tool, pending.args, continuation), { state: 'done' })
  assert.deepEqual(calls.at(-1), {
    tool: 'crm_attribute_archive',
    args: { object_type: 'company', attribute: 'income' },
    continuation,
  })
})

test('DeepCRM policy approvals remain unexecuted, including unexpected elicitation schemas', async () => {
  for (const answer of [
    { content: [], isError: true, structuredContent: { code: 'APPROVAL_REQUIRED' } },
    {
      content: [],
      resultType: 'input_required',
      requestState: 'secret',
      inputRequests: {
        approval: { method: 'elicitation/create', params: {} },
      },
    },
  ] as McpToolResult[]) {
    const provider = createDeepCrmRecordProvider({
      objectType: 'company',
      protectedFields: [],
      call: async () => answer,
    })
    assert.deepEqual(await provider.defineField(field), { state: 'approval_required' })
  }
})

const property = (name: string, type = 'string', extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  type,
  fieldType: 'text',
  groupName: 'companyinformation',
  options: [],
  hubspotDefined: false,
  ...extra,
})
const hubspot = (kind: 'contacts' | 'businesses', lifecycleOptionsReadOnly = false) => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = []
  const provider = createHubSpotRecordProvider({
    objectId: kind === 'contacts' ? '0-1' : '0-2',
    objectType: kind === 'contacts' ? 'contacts' : 'companies',
    nameField: kind === 'contacts' ? 'firstname' : 'name',
    accessToken: 'unit-test-token',
    fetchImpl: async (url, init) => {
      const path = new URL(url.toString()).pathname
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      calls.push({ url: url.toString(), method: init?.method ?? 'GET', body })
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      const object = {
        id: 'same-id',
        properties: { name: 'Harbour', firstname: 'Casey', income: '42' },
        updatedAt: '2026-09-30T12:00:00Z',
      }
      const result = path.endsWith('/groups')
        ? { results: [{ name: 'companyinformation' }] }
        : path.endsWith('/batch/read')
          ? { results: [object] }
          : path.includes('/properties/') && !init?.body
            ? {
                results: [
                  property(kind === 'contacts' ? 'firstname' : 'name', 'string', { hubspotDefined: true }),
                  property('income', 'number'),
                  property('choices', 'enumeration', {
                    fieldType: 'select',
                    options: [
                      { value: 'open', label: 'Open', displayOrder: 0 },
                      { value: 'old', label: 'Old', hidden: true, displayOrder: 1 },
                    ],
                  }),
                  property('computed', 'number', { modificationMetadata: { readOnlyValue: true } }),
                  property('lifecyclestage', 'enumeration', { hubspotDefined: true, fieldType: 'select',
                    modificationMetadata: { readOnlyDefinition: true, readOnlyOptions: lifecycleOptionsReadOnly },
                    options: [{ value: 'lead', label: 'Lead', displayOrder: 0 }] }),
                ],
              }
            : object
      return new Response(JSON.stringify(result))
    },
  })
  return { provider, calls }
}

test('HubSpot company and contact ids stay in separate object APIs and discover custom/read-only properties', async () => {
  for (const kind of ['contacts', 'businesses'] as const) {
    const { provider, calls } = hubspot(kind)
    const current = await provider.get('same-id')
    const shape = await provider.schema()
    assert.equal(current.displayName, kind === 'contacts' ? 'Casey' : 'Harbour')
    assert.equal(current.values.income, 42)
    assert.equal(shape.fields.find((item) => item.key === 'computed')?.readOnly, true)
    assert.equal(shape.fields.find((item) => item.key === 'choices')?.custom, true)
    const read = calls.find((call) =>
      call.url.endsWith(`/objects/2026-09/${kind === 'contacts' ? '0-1' : '0-2'}/batch/read`),
    )
    assert.deepEqual(read?.body.inputs, [{ id: 'same-id' }])
    assert.ok(Array.isArray(read?.body.properties))
  }
})

test('HubSpot field creation uses an existing group and choice updates retain hidden option metadata', async () => {
  const { provider, calls } = hubspot('businesses')
  await provider.defineField(field)
  assert.equal(calls.at(-1)?.body.groupName, 'companyinformation')
  assert.equal(calls.at(-1)?.body.type, 'enumeration')
  await provider.updateField(field)
  assert.deepEqual(calls.at(-1)?.body.options, [
    { value: 'open', label: 'Active', displayOrder: 0, hidden: false },
    { value: 'old', label: 'Old', displayOrder: 1, hidden: true },
    { value: 'new', label: 'New', displayOrder: 1, hidden: false },
  ])
  await provider.updateField(field, false)
  assert.equal(calls.at(-1)?.body.options, undefined, 'A label-only edit rewrote choice options')
  await provider.archiveField('income')
  assert.equal(calls.at(-1)?.method, 'DELETE')
})

test('HubSpot null clears just the changed property; multi-value presentations use a native string property', async () => {
  const { provider, calls } = hubspot('businesses')
  await provider.update('same-id', { income: null }, null)
  assert.deepEqual(calls.at(-1)?.body, { properties: { income: '' } })
  await provider.defineField({ ...field, type: 'text', multiple: true })
  assert.equal(calls.at(-1)?.body.type, 'string')
  assert.equal(calls.at(-1)?.body.fieldType, 'text')
})

test('HubSpot lifecycle choices use option permission and never rewrite the protected definition', async () => {
  const { provider, calls } = hubspot('contacts')
  const current = await provider.schema()
  assert.equal(current.fields.find((item) => item.key === 'lifecyclestage')?.config?.optionsEditable, true)
  const next = { ...field, key: 'lifecyclestage', options: [
    { value: 'lead', label: 'Qualified', icon: 'star' as const, color: '#123456' },
  ] }
  await provider.updateField(next)
  assert.deepEqual(calls.at(-1)?.body, { options: [
    { value: 'lead', label: 'Qualified', displayOrder: 0, hidden: false },
  ] })
  const writes = calls.length
  await provider.updateField(next, false)
  assert.equal(calls.length, writes, 'Presentation-only changes must not mutate the CRM property')
  const readOnly = await hubspot('contacts', true).provider.schema()
  assert.equal(readOnly.fields.find((item) => item.key === 'lifecyclestage')?.config?.optionsEditable, false)
})


test('DeepCRM stage removal archives only omitted options and keeps category, positions and historical choices', async () => {
  let written: Record<string, unknown> = {}
  const shaped = schema()
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async (tool, args) => { if (tool === 'crm_schema_get') return ok(shaped); written = args; return ok({}) } })
  await provider.updateField({ ...field, options: [{ value: 'new', label: 'New', icon: 'star', color: '#123456' }] })
  const options = (written.config as { options: Array<Record<string, unknown>> }).options
  assert.deepEqual(options, [{ id: 'open', label: 'Open', color: 'green', archived: true },
    { id: 'old', label: 'Old', color: 'red', archived: true }, { id: 'new', label: 'New' }])
  assert(!JSON.stringify(written).includes('"icon"'), 'product icon metadata must not enter the provider contract')
})

test('record recovery uses explicit native state filters, redaction, versions and original ids', async () => {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  let deleted = false
  let wrongState = false
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async (tool, args) => {
      calls.push({ tool, args })
      if (tool === 'crm_schema_get') return ok(schema())
      const row = { ...record(), deleted_at: deleted ? '2026-11-09T10:00:00Z' : null }
      if (tool === 'crm_record_get') return ok({ record: row })
      if (tool === 'crm_records_query') return ok({ records: [{ ...row,
        ...(wrongState ? { deleted_at: null } : {}) }], next_cursor: null })
      if (tool === 'crm_record_delete') { deleted = true; return ok({ deleted: true }) }
      if (tool === 'crm_record_restore') { deleted = false; return ok({ record: { ...row, deleted_at: null } }) }
      throw new Error(tool)
    } })
  await provider.list({ limit: 10 })
  assert.deepEqual(calls.find(call => call.tool === 'crm_records_query')?.args,
    { object_type: 'company', record_state: 'active', limit: 10 })
  assert.deepEqual(await provider.delete('record-1', '4'), { state: 'done' })
  assert.deepEqual(calls.at(-1)?.args, { id: 'record-1', expected_version: 4 })
  const removed = await provider.get('record-1', { includeDeleted: true })
  assert.equal(calls.at(-1)?.args.include_deleted, true)
  assert.equal(removed.deletedAt, '2026-11-09T10:00:00Z')
  assert.equal(removed.values.secret, undefined)
  await provider.list({ limit: 10, recordState: 'deleted', cursor: 'opaque-state-bound-cursor' })
  assert.equal(calls.at(-1)?.args.record_state, 'deleted')
  wrongState = true
  await assert.rejects(provider.list({ limit: 10, recordState: 'deleted' }), /CRM_INVALID_RESPONSE/)
  assert.deepEqual(await provider.restore('record-1'), { state: 'done' })
  assert.deepEqual(calls.at(-1)?.args, { id: 'record-1' })
  await assert.rejects(provider.delete('record-1', 'invalid'), /CRM_RECORD_CHANGED/)
})

test('delete and restore retain native refusal, relationship restriction, conflict and unknown outcomes', async () => {
  for (const [native, product] of [['POLICY_DENIED', 'CRM_UNAUTHORIZED'],
    ['DELETE_RESTRICTED', 'CRM_DELETE_RESTRICTED'], ['RESTORE_CONFLICT', 'CRM_RESTORE_CONFLICT'],
    ['VERSION_CONFLICT', 'CRM_RECORD_CHANGED']]) {
    const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
      call: async () => ({ content: [], isError: true, structuredContent: { code: native } }) })
    await assert.rejects(provider.delete('record-1', '4'), { code: product })
    await assert.rejects(provider.restore('record-1'), { code: product })
  }
  let calls = 0
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async () => { calls++; throw new CustomerProviderError('UNAVAILABLE', 'lost') } })
  await assert.rejects(provider.delete('record-1', '4'))
  await assert.rejects(provider.restore('record-1'))
  assert.equal(calls, 2, 'unknown responses never replay mutations')
})

test('native schema refusal preserves canonical denied, missing and upstream error classes', async () => {
  for (const [nativeCode, status, code] of [
    ['POLICY_DENIED', 403, 'CRM_UNAUTHORIZED'],
    ['ACCESS_DENIED', 403, 'CRM_UNAUTHORIZED'],
    ['ROLE_REQUIRED', 403, 'CRM_UNAUTHORIZED'],
    ['UNKNOWN_OBJECT_TYPE', 404, 'CRM_RECORD_NOT_FOUND'],
    ['INTERNAL_ERROR', 502, 'CRM_UPSTREAM_ERROR'],
  ] as const) {
    const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
      call: async () => ({ content: [], isError: true, structuredContent: { code: nativeCode } }) })
    await assert.rejects(provider.schema(), { status, code })
  }
})


test('a primary-redacted native record uses only its permitted ID as the derived display label', async () => {
  const raw = { ...record(), display_name: 'Hidden primary name',
    data: { ...record().data, name: 'Hidden primary name' }, redacted_attributes: ['name', 'secret'] }
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async tool => tool === 'crm_schema_get' ? ok(schema())
      : tool === 'crm_records_query' ? ok({ records: [raw], next_cursor: null }) : ok({ record: raw }) })
  const listed = await provider.list({ limit: 25 })
  const selected = await provider.get(raw.id)
  assert.equal(listed.records[0]?.displayName, raw.id)
  assert.equal(selected.displayName, raw.id)
  assert.equal(JSON.stringify([listed, selected]).includes('Hidden primary name'), false)
})

test('DeepCRM bulk upsert sends rows as one native bulk assert and reads its task back', async () => {
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  let answer: McpToolResult = ok({ task: { taskId: 'task-1', status: 'working', ttl: null,
    createdAt: '2026-12-01T10:00:00.000Z', lastUpdatedAt: '2026-12-01T10:00:00.000Z', pollInterval: 1500 } })
  const provider = createDeepCrmRecordProvider({ objectType: 'person', protectedFields: [],
    call: async (tool, args) => { calls.push({ tool, args }); return answer } })
  const input = { matchField: 'email', rows: [{ name: 'Ada', email: 'ada@example.test' }],
    idempotencyKey: 'bulk-attempt-key', reason: 'Import from the old CRM' }
  assert.deepEqual(await provider.bulkUpsert!(input), { taskId: 'task-1', status: 'working',
    createdAt: '2026-12-01T10:00:00.000Z', lastUpdatedAt: '2026-12-01T10:00:00.000Z', pollIntervalMs: 1500 })
  assert.deepEqual(calls, [{ tool: 'crm_records_bulk_assert', args: { object_type: 'person', match_attribute: 'email',
    rows: [{ data: { name: 'Ada', email: 'ada@example.test' } }], idempotency_key: 'bulk-attempt-key',
    reason: 'Import from the old CRM' } }])
  for (const [code, expected] of [['IDEMPOTENCY_MISMATCH', 'CRM_BULK_ATTEMPT_CHANGED'],
    ['LIMIT_EXCEEDED', 'CRM_BULK_TOO_LARGE'], ['VALIDATION_FAILED', 'CRM_FIELD_VALUE_INVALID'],
    ['POLICY_DENIED', 'CRM_UNAUTHORIZED']]) {
    answer = { isError: true, content: [], structuredContent: { code } } as McpToolResult
    await assert.rejects(provider.bulkUpsert!(input), (error: unknown) => (error as { code?: string }).code === expected)
  }
})
