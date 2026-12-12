import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { paidBrowserFixture } from './paid-browser-fixture.js'
import { disconnectCloudBrowser, persistCloudBrowserConnection } from '../src/connection-management.js'
import {
  ensureAgentBrowser,
  resetAgentBrowser,
  reconcileTombstonedAgentBrowsers,
} from '../src/agent-browser.js'
import { openCloudBrowserSession, releaseCloudBrowserSession } from '../src/session-lifecycle.js'
import { reconcileCloudBrowserBilling } from '../src/usage-reconciliation.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const rotate = (f: Awaited<ReturnType<typeof paidBrowserFixture>>, projectId = f.providerProject) =>
  f.prisma.$transaction((tx) =>
    persistCloudBrowserConnection(
      { prisma: tx, storeSecret: async () => 'rotated-fixture' },
      {
        scope: 'platform',
        organizationId: null,
        userId: null,
        actingUserId: f.user.id,
        apiKey: 'synthetic',
        projectId,
      },
    ),
  )
const disconnect = (f: Awaited<ReturnType<typeof paidBrowserFixture>>) =>
  disconnectCloudBrowser(f.prisma, {
    organizationId: null,
    connectionId: f.connection.id,
    actingUserId: f.user.id,
  })

dbTest(
  'same-project key rotation recovers active work; changing projects cannot strand its cost',
  async () => {
    const f = await paidBrowserFixture()
    try {
      const opened = await openCloudBrowserSession(f.deps, f.input)
      assert.equal((await rotate(f)).id, f.connection.id)
      await assert.rejects(rotate(f, randomUUID()), { code: 'CLOUD_BROWSER_CAPACITY' })
      await assert.rejects(disconnect(f), { code: 'CLOUD_BROWSER_CAPACITY' })
      f.failures.settlementResponse = 1
      await releaseCloudBrowserSession(f.deps, {
        sessionId: opened.sessionId,
        releasedBy: 'test',
        skipCapture: true,
      })
      await assert.rejects(disconnect(f), { code: 'CLOUD_BROWSER_CAPACITY' })
      await reconcileCloudBrowserBilling(f.deps, opened.browserId)
      await disconnect(f)
      assert.equal(
        (await f.prisma.cloudBrowserConnection.findUniqueOrThrow({ where: { id: f.connection.id } })).status,
        'disabled',
      )
    } finally {
      await f.cleanup()
    }
  },
)

dbTest('saved contexts keep their cleanup key until their provider deletion is confirmed', async () => {
  const f = await paidBrowserFixture()
  try {
    const browser = await ensureAgentBrowser(f.deps, {
      organizationId: f.org.id,
      teamId: f.team.id,
      principalUserId: null,
    })
    await assert.rejects(disconnect(f), { code: 'CLOUD_BROWSER_CAPACITY' })
    await assert.rejects(rotate(f, randomUUID()), { code: 'CLOUD_BROWSER_CAPACITY' })
    await rotate(f)
    await resetAgentBrowser(f.prisma, { organizationId: f.org.id, agentBrowserId: browser.id })
    await assert.rejects(disconnect(f), { code: 'CLOUD_BROWSER_CAPACITY' })
    await reconcileTombstonedAgentBrowsers(f.deps)
    await disconnect(f)
  } finally {
    await f.cleanup()
  }
})

dbTest('rotation replaces only the previous encrypted key', async () => {
  const f = await paidBrowserFixture(),
    oldRef = `secret_browserbase_${randomUUID()}`,
    newRef = `secret_browserbase_${randomUUID()}`
  try {
    await f.prisma.mcpOAuthSecret.create({
      data: { ref: oldRef, iv: 'iv', authTag: 'tag', ciphertext: 'old' },
    })
    await f.prisma.cloudBrowserConnection.update({
      where: { id: f.connection.id },
      data: { apiKeyRef: oldRef },
    })
    await f.prisma.$transaction((tx) =>
      persistCloudBrowserConnection(
        {
          prisma: tx,
          storeSecret: async () => {
            await tx.mcpOAuthSecret.create({
              data: { ref: newRef, iv: 'iv', authTag: 'tag', ciphertext: 'new' },
            })
            return newRef
          },
        },
        {
          scope: 'platform',
          organizationId: null,
          userId: null,
          actingUserId: f.user.id,
          apiKey: 'synthetic',
          projectId: f.providerProject,
        },
      ),
    )
    assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: oldRef } }), 0)
    assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: newRef } }), 1)
    await disconnect(f)
    assert.equal(await f.prisma.mcpOAuthSecret.count({ where: { ref: newRef } }), 0)
  } finally {
    await f.prisma.mcpOAuthSecret.deleteMany({ where: { ref: { in: [oldRef, newRef] } } })
    await f.cleanup()
  }
})
