import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { McpToolResult } from '@nessie/mcp-client'
import { createDeepCrmCustomerProvider } from '@nessie/team-admin'

const scope = { orgId: 'uoa-org-1', teamId: 'uoa-team-1' }
const ok = (structuredContent: Record<string, unknown>): McpToolResult =>
  ({ isError: false, content: [], structuredContent })

test('MARATHON-BUG-057: DeepCRM extracts phone numbers across wire shapes, fallback slugs, and redaction', async () => {
  const records = [
    {
      id: 'rec-object-shapes',
      display_name: 'Object Shapes',
      data: {
        phones: [
          { phone_number: '+14155552671' },
          { phone: '+420 777 111 222' },
          { e164: '+447700900123' },
        ],
      },
    },
    {
      id: 'rec-singular-slug',
      display_name: 'Singular Phone Slug',
      data: {
        phone: '+14155552671',
      },
    },
    {
      id: 'rec-phone-numbers-slug',
      display_name: 'Phone Numbers Slug',
      data: {
        phone_numbers: [{ original_phone_number: '001 (415) 555-2671' }],
      },
    },
    {
      id: 'rec-redacted',
      display_name: 'Redacted Phone',
      data: {
        phone: '+14155559999',
      },
      redacted_attributes: ['phones'],
    },
  ]

  const makeProvider = (phoneAttribute?: string) => createDeepCrmCustomerProvider({
    ...scope,
    objectType: 'person',
    displayNameAttribute: 'name',
    emailAttribute: 'emails',
    ...(phoneAttribute ? { phoneAttribute } : {}),
    call: async (tool, args) =>
      tool === 'crm_record_get'
        ? ok({ record: records.find((row) => row.id === args.id) })
        : ok({ records, next_cursor: null }),
  })

  // Mapped to `phones`: handles object shapes, falls back to `phone` / `phone_numbers`, respects redaction.
  const mapped = makeProvider('phones')
  const page = await mapped.list({ limit: 25 })
  assert.deepEqual(page.records.map((row) => [row.key.recordId, row.phones]), [
    ['rec-object-shapes', ['+14155552671', '+420777111222', '+447700900123']],
    ['rec-singular-slug', ['+14155552671']],
    ['rec-phone-numbers-slug', ['+14155552671']],
    ['rec-redacted', []],
  ])
  assert.deepEqual((await mapped.get('rec-singular-slug'))?.phones, ['+14155552671'])
  assert.deepEqual((await mapped.get('rec-object-shapes'))?.phones, [
    '+14155552671', '+420777111222', '+447700900123',
  ])

  // Unset `phoneAttribute`: still surfaces phones in list/get summaries while `findByIdentity` asks nothing.
  const unmapped = makeProvider()
  const unmappedPage = await unmapped.list({ limit: 25 })
  assert.deepEqual(unmappedPage.records.slice(0, 3).map((row) => [row.key.recordId, row.phones]), [
    ['rec-object-shapes', ['+14155552671', '+420777111222', '+447700900123']],
    ['rec-singular-slug', ['+14155552671']],
    ['rec-phone-numbers-slug', ['+14155552671']],
  ])
  assert.deepEqual(await unmapped.findByIdentity({ phone: '+14155552671' }), [])
})
