import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiResponseSchema } from '@nessie/executor-protocol/api'
import { AttachmentRecordSchema } from '../attachments.js'
import type { OrganizationId } from '@nessie/executor-protocol/ids'

test('response envelopes preserve transformed attachment outputs and branded reference types', () => {
  const response = createApiResponseSchema(AttachmentRecordSchema).parse({ data: {
    id: '10000000-0000-4000-8000-000000000001',
    organizationId: '10000000-0000-4000-8000-000000000002', kind: 'file',
    filename: 'example.txt', mime: 'text/plain', sizeBytes: 12n,
    createdAt: '2026-10-16T12:00:00Z', hasThumbnail: false,
  } })
  const size: string = response.data.sizeBytes
  const organization: OrganizationId = response.data.organizationId
  assert.equal(size, '12')
  assert.equal(organization, '10000000-0000-4000-8000-000000000002')
})
