import assert from 'node:assert/strict'
import test from 'node:test'
import { DOCUMENT_PUBLIC_LINK_PATHS as paths } from '@nessie/schemas'
import { loadConfig } from '@nessie/config'
import Fastify from 'fastify'
import { registerSharedDocumentRoutes, sharedDocumentByteRange } from '../src/routes/shared-documents.js'

test('shared media ranges support inclusive, open-ended and suffix requests', () => {
  assert.deepEqual(sharedDocumentByteRange('bytes=1-2', 5n), { start: 1, end: 2 })
  assert.deepEqual(sharedDocumentByteRange('bytes=4-999', 5n), { start: 4, end: 4 })
  assert.deepEqual(sharedDocumentByteRange('bytes=3-', 5n), { start: 3, end: 4 })
  assert.deepEqual(sharedDocumentByteRange('bytes=-2', 5n), { start: 3, end: 4 })
  assert.deepEqual(sharedDocumentByteRange('bytes=-9', 5n), { start: 0, end: 4 })
  for (const invalid of ['bytes=2-1', 'bytes=5-', 'bytes=-', 'bytes=-0', 'bytes=1-2,3-4', 'items=1-2']) {
    assert.equal(sharedDocumentByteRange(invalid, 5n), null, invalid)
  }
})

test('anonymous routes give malformed and unknown capabilities the same response', async t => {
  const app = Fastify()
  t.after(() => app.close())
  const lookups: unknown[] = []
  const buckets: string[] = []
  registerSharedDocumentRoutes(app, {
    config: loadConfig(),
    rateLimiter: { guard: async (input: { rules: { ip: { bucket: string } } }) => {
      buckets.push(input.rules.ip.bucket)
      return { allowed: true }
    } },
    prisma: { documentPublicLink: { findFirst: async (query: unknown) => {
      lookups.push(query)
      return null
    } } },
  } as unknown as Parameters<typeof registerSharedDocumentRoutes>[1])
  const unknown = 'A'.repeat(43)
  const urls = [paths.api('bad'), paths.api(unknown), paths.content(unknown), paths.attachment(unknown, 'bad'), paths.logo(unknown)]
  for (const url of urls) {
    const response = await app.inject(url)
    assert.deepEqual([response.statusCode, response.body, response.headers['x-robots-tag'],
      response.headers['cache-control']], [404, '', 'noindex', 'no-store'])
  }
  assert.deepEqual(lookups.map(query => (query as { where: unknown }).where),
    Array.from({ length: 4 }, () => ({ token: unknown, revokedAt: null })))
  assert.deepEqual(buckets, Array.from({ length: 5 }, () => 'document.shared.ip'))
})
