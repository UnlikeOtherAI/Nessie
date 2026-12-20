import assert from 'node:assert/strict'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'

import { createDeepCrmRecordProvider } from '../src/services/comms/crm-records/deepcrm.js'

const ok = (structuredContent: Record<string, unknown>): McpToolResult => ({
  content: [],
  structuredContent,
})

const companySchema = () => ({
  id: 'obj-company',
  slug: 'company',
  primary_attribute: 'name',
  archived_at: null,
  attributes: [
    {
      slug: 'name',
      name: 'Name',
      description: 'Business name',
      type: 'text',
      config: {},
      is_multi: false,
      is_required: true,
      is_unique: false,
      is_system: true,
      value_source: 'stored',
      archived_at: null,
    },
  ],
})

test('DeepCRM business displayName preserves primary Name capitalization on list and detail reads', async () => {
  const raw = {
    id: 'company-1',
    object_type: 'company',
    display_name: 'qa combo biz h1',
    version: 1,
    data: { name: 'QA Combo Biz H1' },
    redacted_attributes: [],
  }
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool) => (tool === 'crm_schema_get'
      ? ok(companySchema())
      : tool === 'crm_records_query'
        ? ok({ records: [raw], next_cursor: null })
        : ok({ record: raw })),
  })

  const listed = await provider.list({ limit: 25 })
  const detail = await provider.get(raw.id)
  assert.equal(listed.records[0]?.displayName, 'QA Combo Biz H1')
  assert.equal(detail.displayName, 'QA Combo Biz H1')
})

test('DeepCRM keeps upstream display_name when it differs from primary text and stays redacted when primary is hidden', async () => {
  const distinct = {
    id: 'company-2',
    object_type: 'company',
    display_name: 'Harbour Bakery (HQ)',
    version: 2,
    data: { name: 'Harbour Bakery' },
    redacted_attributes: [],
  }
  const redacted = {
    id: 'company-3',
    object_type: 'company',
    display_name: 'secret co',
    version: 1,
    data: { name: 'Secret Co' },
    redacted_attributes: ['name'],
  }
  const provider = createDeepCrmRecordProvider({
    objectType: 'company',
    protectedFields: [],
    call: async (tool, args) => (tool === 'crm_schema_get'
      ? ok(companySchema())
      : tool === 'crm_records_query'
        ? ok({ records: [distinct, redacted], next_cursor: null })
        : ok({ record: args.id === redacted.id ? redacted : distinct })),
  })

  const listed = await provider.list({ limit: 25 })
  assert.deepEqual(listed.records.map((item) => item.displayName), ['Harbour Bakery (HQ)', 'company-3'])
  assert.equal((await provider.get(redacted.id)).displayName, 'company-3')
})
