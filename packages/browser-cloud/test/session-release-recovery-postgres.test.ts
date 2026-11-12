import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { BrowserbaseClient } from '../src/browserbase-client.js'
import { BROWSER_RELEASE_CLAIM_MS, releaseCloudBrowser } from '../src/session-release.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('release takeover retries the same remote stop and fences late successes and failures', { timeout: 30_000 }, async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: 'Release recovery ' + randomUUID() } })
  const user = await prisma.user.create({ data: { email: randomUUID() + '@example.test', displayName: 'Owner' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const connection = await prisma.cloudBrowserConnection.create({ data: { organizationId: organization.id,
    scope: 'user', userId: user.id, createdByUserId: user.id, apiKeyRef: 'synthetic-release-key' } })
  for (const lateFailure of [false, true]) {
    let now = new Date()
    const remoteId = 'remote-' + randomUUID()
    const browser = await prisma.cloudBrowser.create({ data: { organizationId: organization.id,
      connectionId: connection.id, sessionKind: 'private', status: 'active', browserbaseSessionId: remoteId,
      expiresAt: new Date(now.getTime() + 600_000) } })
    let started!: () => void, resume!: () => void
    const dispatched = new Promise<void>(resolve => { started = resolve })
    const held = new Promise<void>(resolve => { resume = resolve })
    const remoteStops: string[] = []
    const client = { endSession: async (id: string) => {
      remoteStops.push(id)
      if (remoteStops.length === 1) {
        started()
        await held
        if (lateFailure) throw new Error('Late remote failure')
      }
    } } as BrowserbaseClient
    const deps = { prisma, resolveSecret: async () => 'synthetic', clientFactory: () => client, now: () => now }
    const old = releaseCloudBrowser(deps, { browserId: browser.id, releasedBy: 'old-process' })
    try {
      await dispatched
      assert.equal(await releaseCloudBrowser(deps, { browserId: browser.id, releasedBy: 'competitor' }), false)
      assert.equal(remoteStops.length, 1, 'a live claim excludes competing releasers')
      now = new Date(now.getTime() + BROWSER_RELEASE_CLAIM_MS + 1)
      // Its session TTL is still in the future: claim expiry alone must recover it.
      // Use the reaper's supported stop operation on this fixture only; never sweep other tests' rows.
      assert.equal(await releaseCloudBrowser(deps, { browserId: browser.id, releasedBy: 'reaper' }), true)
      const recovered = await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: browser.id } })
      assert.equal(recovered.status, 'released')
      assert.equal(recovered.releasedBy, 'reaper')
      assert.equal(recovered.releaseClaimId, null)
      assert.deepEqual(remoteStops, [remoteId, remoteId])
      resume()
      assert.equal(await old, false)
      const settled = await prisma.cloudBrowser.findUniqueOrThrow({ where: { id: browser.id } })
      assert.equal(settled.status, 'released')
      assert.equal(settled.releasedBy, 'reaper')
      assert.equal(settled.lastError, null)
    } finally { resume(); await old }
  }
})
