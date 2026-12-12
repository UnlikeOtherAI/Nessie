import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { createApiClient } from '@nessie/client-core'
import { AttachmentRecordSchema, TeamDirectoryRecordSchema } from '@nessie/schemas'
import { uploadAttachment } from '../src/lib/uploads'
import { startFileUpload } from '../src/lib/upload-xhr'

const id = '10000000-0000-4000-8000-000000000001'
const team = { id, name: 'Product', projectId: id, createdAt: '2026-10-16T12:00:00Z', memberCount: 2,
  callProvider: 'jitsi', externallyManaged: true,
  callProviderAvailability: { jitsi: true, google_meet: false, microsoft_teams: true } }
const attachment = { id, organizationId: id, kind: 'image', mime: 'image/png', filename: 'file.png',
  sizeBytes: '12', createdAt: '2026-10-16T12:00:00Z', emailMessageId: id, hasThumbnail: true }

test('the directory contract retains deployment availability and UOA management, rejecting incomplete responses', () => {
  assert.deepEqual(TeamDirectoryRecordSchema.parse(team), team)
  for (const field of ['externallyManaged', 'callProviderAvailability', 'memberCount']) {
    const invalid = { ...team }; delete invalid[field as keyof typeof invalid]
    assert.equal(TeamDirectoryRecordSchema.safeParse(invalid).success, false, field)
  }
})
test('malformed team JSON cannot populate a successful query cache', async (t) => {
  const invalid = { ...team, callProviderAvailability: undefined }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [invalid] }))
  const api = createApiClient({ baseUrl: 'https://api.example', token: null })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  try {
    await assert.rejects(client.fetchQuery({ queryKey: ['contract-test'],
      queryFn: () => api.get('/api/v1/identity/teams', TeamDirectoryRecordSchema.array()) }), { code: 'INVALID_RESPONSE' })
    assert.equal(client.getQueryData(['contract-test']), undefined)
  } finally { client.clear() }
})
test('multipart fetch validates both envelope and attachment, retaining email and thumbnail facts', async (t) => {
  let payload: unknown = { data: attachment }
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload))
  const file = new File(['image'], 'file.png')
  assert.deepEqual(await uploadAttachment(file, null), attachment)
  for (const malformed of [{}, { data: { ...attachment, hasThumbnail: undefined } }, { data: null }]) {
    payload = malformed
    await assert.rejects(uploadAttachment(file, null))
  }
})
test('progress upload uses the same attachment contract and rejects malformed successful data', async (t) => {
  let payload: unknown = { data: attachment }
  class Xhr {
    upload = {}; status = 201; responseText = ''; onload = () => undefined
    open() {} setRequestHeader() {}
    send() { this.responseText = JSON.stringify(payload); queueMicrotask(() => this.onload()) }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest')
  Object.defineProperty(globalThis, 'XMLHttpRequest', { configurable: true, value: Xhr })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'XMLHttpRequest', previous)
    else Reflect.deleteProperty(globalThis, 'XMLHttpRequest')
  })
  const upload = () => startFileUpload({ file: new File(['x'], 'file.png'), path: '/api/v1/knowledge/uploads',
    token: null, schema: AttachmentRecordSchema }).result
  assert.deepEqual(await upload(), attachment)
  payload = { data: { ...attachment, hasThumbnail: undefined } }
  await assert.rejects(upload(), /Malformed upload response/)
})
