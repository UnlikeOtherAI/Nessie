import assert from 'node:assert/strict'

import { Prisma, PrismaClient } from '@prisma/client'
import { ensureAgentBrowser, reconcileTombstonedAgentBrowsers, resetAgentBrowser } from '../src/agent-browser.js'
import { reapExpiredCloudBrowserSessions, releaseSessionsForRun } from '../src/session-lifecycle.js'
import { CloudBrowserDeps } from '../src/session-lifecycle.js'

import { runDatabaseTest, openSession, seed, depsFor, connect, fakeClient } from './agent-browser-postgres-fixture.js'
import { paidBrowserFixture } from './paid-browser-fixture.js'

runDatabaseTest('reset stops pointing at the context before anything deletes it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable reset')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    await prisma.agentBrowserLogin.create({
      data: {
        organizationId: s.organizationId,
        agentBrowserId: browser.id,
        userId: s.ownerUserId,
        serviceHint: 'Google',
      },
    })

    const result = await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })
    assert.equal(result.tombstoned, true)

    // Tombstoned first: no run can reach it, and the logins are gone because
    // they describe state that no longer exists.
    const tombstoned = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { status: true, browserbaseContextId: true },
    })
    assert.equal(tombstoned?.status, 'tombstoned')
    assert.equal(
      await prisma.agentBrowserLogin.count({ where: { agentBrowserId: browser.id } }),
      0,
    )
    assert.ok(
      !calls.some((call) => call.startsWith('context:delete')),
      'the remote delete belongs to the reconciler, not the transaction',
    )

    // The next open gets a fresh browser rather than the retired one.
    const fresh = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    assert.notEqual(fresh.id, browser.id)

    const deleted = await reconcileTombstonedAgentBrowsers(deps, { limit: 5 })
    assert.equal(deleted, 1)
    assert.ok(calls.includes(`context:delete:${tombstoned?.browserbaseContextId}`))
    assert.equal(await prisma.agentBrowser.count({ where: { id: browser.id } }), 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('reset refuses while a browser stop remains unknown', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable reset busy')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    const opened = await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.teamAgentId,
      requestedByUserId: s.ownerUserId,
      agentBrowser: {
        id: browser.id,
        connectionId: browser.connectionId,
        browserbaseContextId: browser.browserbaseContextId,
        hasLogins: false,
      },
    })
    await prisma.cloudBrowserSession.update({
      where: { id: opened.sessionId },
      data: { status: 'unknown' },
    })

    await assert.rejects(
      resetAgentBrowser(prisma, {
        organizationId: s.organizationId,
        agentBrowserId: browser.id,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_CAPACITY',
    )
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a browser whose remote stop failed is retried, not abandoned', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'unknown retry')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const store = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    // `unknown` is what a failed provider stop leaves behind — the row most
    // likely to still be costing money, and previously the one the reaper
    // skipped forever. It still holds the store, so nothing reopens it on
    // top of a provider session that may still be running.
    const stranded = await prisma.cloudBrowser.create({
      data: {
        sessionKind: 'team',
        organizationId: s.organizationId,
        connectionId: store.connectionId,
        agentBrowserId: store.id,
        browserbaseSessionId: 'bb-unknown',
        status: 'unknown',
        expiresAt: new Date(Date.now() - 60_000),
      },
    })
    const attach = {
      id: store.id,
      connectionId: store.connectionId,
      browserbaseContextId: store.browserbaseContextId,
      hasLogins: false,
      viewport: store.viewport,
    }

    await assert.rejects(
      openSession(deps, {
        organizationId: s.organizationId,
        runId: s.runId,
        threadId: s.threadId,
        agentId: s.teamAgentId,
        requestedByUserId: s.ownerUserId,
        agentBrowser: attach,
      }),
      (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN',
      'an unknown remote browser still holds its store',
    )

    await reapExpiredCloudBrowserSessions(deps, { limit: 10 })

    assert.ok(calls.includes('end:bb-unknown'), 'the reaper must retry the provider stop')
    const row = await prisma.cloudBrowser.findUnique({
      where: { id: stranded.id },
      select: { status: true },
    })
    assert.equal(row?.status, 'released')
    // Confirmed gone, the store opens again.
    await openSession(deps, {
      organizationId: s.organizationId,
      runId: s.runId,
      threadId: s.threadId,
      agentId: s.teamAgentId,
      requestedByUserId: s.ownerUserId,
      agentBrowser: attach,
    })
  } finally {
    await releaseSessionsForRun(deps, { runId: s.runId, releasedBy: 'test' })
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a reconciler that loses the tombstone claim deletes nothing', async () => {
  // Horizontal-scaling audit 5.10: the reconciler read tombstoned rows and
  // deleted them with no claim, so on N instances the same snapshot was acted
  // on N times — one won, and every loser's provider error was written to
  // `lastError` as though the row itself were broken. The claim is a
  // conditional `tombstoned → deleting`, and only real Postgres can decide it.
  const prisma = new PrismaClient()
  const peer = new PrismaClient()
  const s = await seed(prisma, 'durable claim')
  const calls: string[] = []
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    const claimed = await prisma.agentBrowser.findUniqueOrThrow({
      where: { id: browser.id },
      select: { browserbaseContextId: true },
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })

    // A peer reconciler claims the row between this one's snapshot and its own
    // claim — the interleaving read-then-delete could not survive.
    let races = 0
    const raced = prisma.$extends({
      query: {
        agentBrowser: {
          findMany: async ({ args, query }) => {
            const rows = await query(args)
            if (races === 0) {
              races += 1
              await peer.agentBrowser.updateMany({
                where: { id: browser.id, status: 'tombstoned' },
                data: { status: 'deleting' },
              })
            }
            return rows
          },
        },
      },
    }) as unknown as PrismaClient

    await reconcileTombstonedAgentBrowsers(depsFor(raced, calls), { limit: 5 })
    assert.equal(races, 1)
    assert.ok(
      !calls.includes(`context:delete:${claimed.browserbaseContextId}`),
      'the loser must not call Browserbase for a context the winner is deleting',
    )
    const row = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { lastError: true, status: true },
    })
    // Still the winner's to finish, and with no invented error on it.
    assert.equal(row?.status, 'deleting')
    assert.equal(row?.lastError, null)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
    await peer.$disconnect()
  }
})

/**
 * Force a row into `deleting` with an `updated_at` of this age, the way a
 * process killed mid-delete leaves it behind. Raw SQL because Prisma stamps
 * `@updatedAt` on every write it issues, so it cannot age a row.
 */
const strandInDeleting = async (
  prisma: PrismaClient,
  id: string,
  ageMinutes: number,
): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE agent_browsers
    SET status = 'deleting'::"AgentBrowserStatus",
        updated_at = now() - make_interval(mins => ${ageMinutes}::int)
    WHERE id = ${id}::uuid
  `)
}


runDatabaseTest('a browser stranded in deleting is reclaimed once it is old enough', async () => {
  // The leak this closes: the claim moves `tombstoned → deleting` before the
  // provider call, and the sweep only ever selected `tombstoned`. A process
  // killed between the two left the row in `deleting` for good, so the remote
  // context — which holds encrypted login state — stayed in somebody's
  // Browserbase account with no reaper and no alert.
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable stranded delete')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })
    // Past the ten-minute horizon: a delete that has made no progress for this
    // long belongs to a process that is not coming back.
    await strandInDeleting(prisma, browser.id, 30)

    const deleted = await reconcileTombstonedAgentBrowsers(deps, { limit: 5 })

    assert.equal(deleted, 1)
    assert.ok(
      calls.includes(`context:delete:${browser.browserbaseContextId}`),
      'the context behind a stranded claim must actually be deleted',
    )
    assert.equal(await prisma.agentBrowser.count({ where: { id: browser.id } }), 0)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a fresh deleting claim is left to the instance that took it', async () => {
  // The other half of the horizon. If a `deleting` row were claimable
  // immediately, the status would stop being a claim at all: the next tick —
  // on this replica or any other — would call Browserbase for a context whose
  // delete is still in flight, which is the duplicate provider call the claim
  // was added to prevent.
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable fresh delete')
  const calls: string[] = []
  const deps = depsFor(prisma, calls)
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(deps, {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })
    // Inside the horizon: somebody is working on it.
    await strandInDeleting(prisma, browser.id, 1)

    const deleted = await reconcileTombstonedAgentBrowsers(deps, { limit: 5 })

    assert.equal(deleted, 0)
    assert.ok(
      !calls.includes(`context:delete:${browser.browserbaseContextId}`),
      'a claim younger than the horizon is not this tick\u2019s to take',
    )
    const row = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { lastError: true, status: true },
    })
    assert.equal(row?.status, 'deleting')
    assert.equal(row?.lastError, null)
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})


runDatabaseTest('a failed provider delete hands the row back for the next sweep', async () => {
  // The other half of the claim: `deleting` must not be a one-way door, or a
  // provider blip strands an encrypted context nobody will ever look at again.
  const prisma = new PrismaClient()
  const s = await seed(prisma, 'durable claim retry')
  const calls: string[] = []
  const failing: CloudBrowserDeps = {
    ...depsFor(prisma, calls),
    clientFactory: () => ({
      ...fakeClient(calls),
      deleteContext: async () => {
        throw new Error('browserbase is down')
      },
    }),
  }
  try {
    await connect(prisma, { organizationId: s.organizationId, scope: 'platform' })
    const browser = await ensureAgentBrowser(depsFor(prisma, calls), {
      teamId: s.teamId,
      organizationId: s.organizationId,
      principalUserId: null,
    })
    await resetAgentBrowser(prisma, {
      organizationId: s.organizationId,
      agentBrowserId: browser.id,
    })

    await reconcileTombstonedAgentBrowsers(failing, { limit: 5 })

    const row = await prisma.agentBrowser.findUnique({
      where: { id: browser.id },
      select: { lastError: true, status: true },
    })
    assert.equal(row?.status, 'tombstoned')
    assert.equal(row?.lastError, 'browserbase is down')
  } finally {
    await s.cleanup()
    await prisma.$disconnect()
  }
})

runDatabaseTest('failed legacy context deletions yield to later recoverable contexts', async () => {
  const f = await paidBrowserFixture()
  const attempted: string[] = []
  const client = f.deps.clientFactory!({ apiKey: 'synthetic', projectId: f.providerProject })
  const deps = { ...f.deps, clientFactory: () => ({ ...client,
    deleteContext: async (id: string) => {
      attempted.push(id)
      if (id.startsWith('failed-')) throw new Error('Revoked legacy credential')
    },
  }) }
  try {
    const rows = []
    for (let index = 0; index < 22; index += 1) {
      rows.push(await f.prisma.agentBrowser.create({ data: {
        organizationId: f.org.id, connectionId: f.connection.id, teamId: f.team.id,
        kind: 'team', status: 'tombstoned',
        browserbaseContextId: index === 0 ? 'still-open' : index < 21 ? `failed-${index}` : 'recoverable',
        tombstonedAt: new Date(Date.now() - 60_000 + index),
        updatedAt: new Date(Date.now() - 60_000 + index),
      } }))
    }
    await f.prisma.cloudBrowser.create({ data: {
      organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team',
      status: 'active', agentBrowserId: rows[0]!.id, expiresAt: new Date(Date.now() + 60_000),
    } })
    assert.equal(await reconcileTombstonedAgentBrowsers(deps), 0)
    assert.equal(attempted.length, 20)
    assert.equal(await reconcileTombstonedAgentBrowsers(deps), 1)
    assert.equal(attempted[20], 'recoverable')
    assert.ok(!attempted.includes('still-open'))
    assert.equal(await f.prisma.agentBrowser.count({ where: { id: rows[21]!.id } }), 0)
  } finally {
    await f.cleanup()
  }
})

/**
 * The isolation the product promises, at the level it actually lives: a
 * Browserbase context.
 *
 * The Personal Assistant is ONE agent row per organisation — everyone meets it
 * through their own DM and their own presence binding, not their own agent. So
 * keyed by agent alone, every colleague shared a cookie jar: one person's
 * Gmail sat inside everybody's assistant, and that is the case this pins.
 * An ordinary team agent keeps one shared browser on purpose, which is what
 * its sharing banner promises, so that is pinned here too — the two rules are
 * one decision and would drift apart if only one were tested.
 */
