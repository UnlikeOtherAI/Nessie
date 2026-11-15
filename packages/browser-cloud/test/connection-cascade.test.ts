import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveConnectionForRun } from '../src/session-lifecycle.js'

for (const requester of ['member', null]) {
  test(`provider resolution is central for ${requester ?? 'unattended work'}`, async () => {
    let query: unknown
    const platform = { id: 'central', scope: 'platform', projectId: 'project', apiKeyRef: 'opaque' }
    const prisma = {
      cloudBrowserConnection: {
        findFirst: async (input: unknown) => {
          query = input
          return platform
        },
      },
    }
    const result = await resolveConnectionForRun(prisma as never, {
      organizationId: 'org',
      teamId: 'team',
      requestedByUserId: requester,
    })
    assert.equal(result?.id, platform.id)
    assert.deepEqual(query, {
      where: { scope: 'platform', organizationId: null, status: 'active' },
      select: { id: true, scope: true, projectId: true, apiKeyRef: true },
    })
  })
}

test('an absent central account never falls back to a personal or team key', async () => {
  let reads = 0
  const prisma = {
    cloudBrowserConnection: {
      findFirst: async () => {
        reads++
        return null
      },
    },
  }
  assert.equal(
    await resolveConnectionForRun(prisma as never, {
      organizationId: 'org',
      teamId: 'team',
      requestedByUserId: 'user',
    }),
    null,
  )
  assert.equal(reads, 1)
})
