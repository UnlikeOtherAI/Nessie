import assert from 'node:assert/strict'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import { createDeepCrmRecordProvider } from '../src/services/comms/crm-records/deepcrm.js'

const ok = (structuredContent: Record<string, unknown>): McpToolResult => ({
  content: [], isError: false, structuredContent,
})
const object = (type = 'text') => ({ id: 'native-company', slug: 'company', primary_attribute: 'name',
  archived_at: null, attributes: [{ slug: 'name', name: 'Name', type, value_source: 'stored',
    config: {}, archived_at: null }] })
const hidden = { id: 'permitted-native-id', object_type: 'company', display_name: 'Hidden primary token',
  version: 1, data: {}, redacted_attributes: ['name'] }

for (const type of ['text', 'personal_name']) {
  test('native name search uses an explicit authorised ' + type + ' attribute, never the full-text index', async () => {
    const calls: Record<string, unknown>[] = []
    const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
      call: async (tool, args) => {
        if (tool === 'crm_schema_get') return ok(object(type))
        assert.equal(tool, 'crm_records_query')
        calls.push(args)
        return ok({ records: [], next_cursor: null })
      } })
    await provider.list({ query: 'Adéla Studio', cursor: 'native-page-two', limit: 25 })
    assert.deepEqual(calls, [{
      object_type: 'company',
      record_state: 'active',
      limit: 25,
      cursor: 'native-page-two',
      filter: {
        attribute: 'name', op: 'contains', value: type === 'personal_name' ? { full: 'Adéla Studio' } : 'Adéla Studio',
      },
    }])
    await provider.list({ limit: 25 })
    assert.deepEqual(calls[1], { object_type: 'company', record_state: 'active', limit: 25 })
  })
}

test('a hidden primary-name query preserves native denial instead of returning index-membership matches', async () => {
  const calls: Record<string, unknown>[] = []
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async (tool, args) => {
      if (tool === 'crm_schema_get') return ok(object())
      calls.push(args)
      if (args.filter) {
        assert.deepEqual(args.filter, { attribute: 'name', op: 'contains', value: 'Hidden primary token' })
        return { content: [], isError: true, structuredContent: { code: 'POLICY_DENIED' } }
      }
      return ok({ records: [hidden], next_cursor: null })
    } })
  await assert.rejects(provider.list({ query: 'Hidden primary token', limit: 25 }),
    { status: 403, code: 'CRM_UNAUTHORIZED' })
  const browsing = await provider.list({ limit: 25 })
  assert.equal(browsing.records[0]?.displayName, hidden.id)
  assert.equal(JSON.stringify(browsing).includes('Hidden primary token'), false)
  assert.equal(calls.some(args => 'text' in (args.filter as Record<string, unknown> ?? {})), false)
})

test('an unsupported primary-field type refuses search without dispatching a native index query', async () => {
  let reads = 0
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async tool => {
      if (tool === 'crm_schema_get') return ok(object('number'))
      reads += 1
      return ok({ records: [], next_cursor: null })
    } })
  await assert.rejects(provider.list({ query: '42', limit: 25 }), { code: 'CRM_SEARCH_UNSUPPORTED' })
  assert.equal(reads, 0)
})
