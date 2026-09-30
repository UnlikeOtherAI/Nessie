import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma, type PrismaClient } from '@prisma/client'

import { reapExpiredCloudBrowserSessions } from '../src/session-release.js'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import type { CloudBrowserDeps } from '../src/session-foundation.js'

const fixture = (end: (id: string) => Promise<void>) => {
  const writes: Record<string, unknown>[] = []
  const reads: unknown[] = []
  const row = { browserbaseSessionId: 'original-provider-session',
    connection: { id: 'original-connection', projectId: 'provider-project', apiKeyRef: 'original-key', scope: 'team' } }
  const prisma = {
    browserPersonalAccessGrant: { updateMany: async () => ({ count: 1 }) },
    cloudBrowserSession: {
      findMany: async (query: unknown) => { reads.push(query); return [{ id: 'original-session' }] },
      count: async () => { throw new Error('Maintenance must never read a capture capability') },
      updateMany: async (query: { data: Record<string, unknown> }) => { writes.push(query.data); return { count: 1 } },
      findUnique: async () => row,
    },
  } as unknown as PrismaClient
  const deps: CloudBrowserDeps = {
    prisma, encryptionSecret: 'fixture-only',
    resolveSecret: async (ref) => { assert.equal(ref, 'original-key'); return 'fixture-provider-key' },
    connect: async () => { throw new Error('Maintenance must never dial a content capture') },
    clientFactory: () => ({ endSession: end } as unknown as BrowserbaseClient),
  }
  return { deps, reads, writes }
}

test('mechanical browser expiry stops the exact provider session without last-look content capture', async () => {
  const stopped: string[] = []
  const { deps, reads, writes } = fixture(async (id) => { stopped.push(id) })
  assert.equal(await reapExpiredCloudBrowserSessions(deps, { sessionId: 'original-session', limit: 1 }), 1)
  assert.deepEqual(stopped, ['original-provider-session'])
  assert.equal(reads.length, 1)
  assert.deepEqual(writes[0], { status: 'releasing', connectCapabilityCiphertext: null, originGate: Prisma.DbNull })
  assert.equal(writes[1].status, 'released')
  assert.equal(writes[1].releasedBy, 'reaper')
})

test('mechanical expiry stores a fixed refusal reason without provider error text', async () => {
  const { deps, writes } = fixture(async () => { throw new Error('opaque provider URL or token must not persist') })
  assert.equal(await reapExpiredCloudBrowserSessions(deps, { sessionId: 'original-session', limit: 1 }), 0)
  assert.equal(writes[1].status, 'unknown')
  assert.equal(writes[1].lastError, 'BROWSER_RELEASE_FAILED')
  assert.ok(!JSON.stringify(writes).includes('opaque provider'))
})
