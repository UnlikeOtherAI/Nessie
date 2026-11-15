import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { paidBrowserFixture } from './paid-browser-fixture.js'
import { reapExpiredCloudBrowserSessions, releaseCloudBrowser } from '../src/session-release.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('failed old stops yield to later browsers and retry with persisted backoff', async () => {
  const f = await paidBrowserFixture()
  let now = new Date(Date.now() + 60_000)
  const attempted: string[] = []
  const originalClient = f.deps.clientFactory!({ apiKey: 'synthetic', projectId: f.providerProject })
  const deps = { ...f.deps, now: () => now, clientFactory: () => ({
    ...originalClient,
    endSession: async (id: string) => {
      attempted.push(id)
      if (id.startsWith('failed-')) throw new Error('Credential remains revoked')
    },
  }) }
  try {
    const rows = []
    for (let index = 0; index < 21; index += 1) {
      rows.push(await f.prisma.cloudBrowser.create({ data: {
        organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team', status: 'unknown',
        browserbaseSessionId: index < 20 ? `failed-${index}` : 'recoverable',
        expiresAt: new Date(now.getTime() - 60_000 + index),
        stopRetryAt: new Date(now.getTime() - 60_000 + index),
      } }))
    }
    await reapExpiredCloudBrowserSessions(deps)
    assert.equal(attempted.length, 20)
    assert.ok(!attempted.includes('recoverable'))
    const deferred = await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: rows[0]!.id } })
    assert.equal(deferred.status, 'unknown')
    assert.equal(deferred.stopAttempts, 1)
    assert.equal(deferred.stopRetryAt.getTime(), now.getTime() + 30_000)

    await reapExpiredCloudBrowserSessions(deps)
    assert.equal(attempted.length, 21)
    assert.equal(attempted.at(-1), 'recoverable')
    assert.equal((await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: rows[20]!.id } })).status, 'released')

    now = new Date(now.getTime() + 30_000)
    await reapExpiredCloudBrowserSessions(deps)
    const retried = await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: rows[0]!.id } })
    assert.equal(retried.stopAttempts, 2)
    assert.equal(retried.stopRetryAt.getTime(), now.getTime() + 60_000)
    assert.equal(attempted.filter((id) => id === 'failed-0').length, 2)

    // Retry scheduling is durable and bounded even after many provider failures.
    await f.prisma.cloudBrowser.update({ where: { id: rows[0]!.id },
      data: { stopAttempts: 100, stopRetryAt: now } })
    await reapExpiredCloudBrowserSessions(deps)
    assert.equal((await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: rows[0]!.id } }))
      .stopRetryAt.getTime(), now.getTime() + 15 * 60_000)
  } finally {
    await f.cleanup()
  }
})

databaseTest('billing writes cannot renew a crashed stop lease', async () => {
  const f = await paidBrowserFixture()
  const now = new Date(Date.now() + 60_000)
  const attempted: string[] = []
  const originalClient = f.deps.clientFactory!({ apiKey: 'synthetic', projectId: f.providerProject })
  const deps = { ...f.deps, now: () => now, clientFactory: () => ({
    ...originalClient, endSession: async (id: string) => { attempted.push(id) },
  }) }
  try {
    const expired = await f.prisma.cloudBrowser.create({ data: {
      organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team', status: 'releasing',
      browserbaseSessionId: 'crashed-stop', expiresAt: new Date(now.getTime() - 60_000),
      stopRetryAt: new Date(now.getTime() - 1), stopAttempts: 1,
    } })
    const running = await f.prisma.cloudBrowser.create({ data: {
      organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team', status: 'releasing',
      browserbaseSessionId: 'running-stop', expiresAt: new Date(now.getTime() - 60_000),
      stopRetryAt: new Date(now.getTime() + 60_000), stopAttempts: 1,
    } })
    await f.prisma.cloudBrowser.update({ where: { id: expired.id }, data: { updatedAt: now } })
    await reapExpiredCloudBrowserSessions(deps)
    assert.deepEqual(attempted, ['crashed-stop'])
    assert.equal((await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: expired.id } })).status, 'released')
    assert.equal((await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: running.id } })).status, 'releasing')
  } finally {
    await f.cleanup()
  }
})

databaseTest('an ownerless failed stop retries before the original browser deadline', async () => {
  const f = await paidBrowserFixture()
  const now = new Date(Date.now() + 60_000)
  const attempted: string[] = []
  const client = f.deps.clientFactory!({ apiKey: 'synthetic', projectId: f.providerProject })
  const deps = { ...f.deps, now: () => now, clientFactory: () => ({
    ...client, endSession: async (id: string) => { attempted.push(id) },
  }) }
  try {
    for (const due of [true, false]) {
      await f.prisma.cloudBrowser.create({ data: {
        organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team', status: 'unknown',
        browserbaseSessionId: due ? 'due-stop' : 'backing-off', stopAttempts: 1,
        expiresAt: new Date(now.getTime() + 30 * 60_000),
        stopRetryAt: new Date(now.getTime() + (due ? 0 : 30_000)),
      } })
    }
    await reapExpiredCloudBrowserSessions(deps)
    assert.deepEqual(attempted, ['due-stop'])
  } finally {
    await f.cleanup()
  }
})

databaseTest('a late stop failure cannot overwrite a newer successful claim', async () => {
  const f = await paidBrowserFixture()
  let now = new Date(Date.now() + 60_000)
  let entered!: () => void
  let failOld!: (error: Error) => void
  const firstStarted = new Promise<void>((resolve) => { entered = resolve })
  let calls = 0
  const originalClient = f.deps.clientFactory!({ apiKey: 'synthetic', projectId: f.providerProject })
  const deps = { ...f.deps, now: () => now, clientFactory: () => ({
    ...originalClient,
    endSession: async () => {
      if (calls++ === 0) {
        entered()
        await new Promise<void>((_, reject) => { failOld = reject })
      }
    },
  }) }
  try {
    const row = await f.prisma.cloudBrowser.create({ data: {
      organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team', status: 'unknown',
      browserbaseSessionId: 'late-stop', expiresAt: new Date(now.getTime() - 60_000), stopRetryAt: now,
    } })
    const old = releaseCloudBrowser(deps, { browserId: row.id, releasedBy: 'reaper' })
    await firstStarted
    now = new Date(now.getTime() + 5 * 60_000 + 1)
    await reapExpiredCloudBrowserSessions(deps)
    failOld(new Error('Old connection finally failed'))
    await old
    const final = await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: row.id } })
    assert.equal(calls, 2)
    assert.equal(final.status, 'released')
    assert.equal(final.stopAttempts, 2)
  } finally {
    await f.cleanup()
  }
})

databaseTest('a worker delayed after claiming cannot borrow a newer stop claim', async () => {
  const f = await paidBrowserFixture()
  let now = new Date(Date.now() + 60_000)
  let entered!: () => void
  let resume!: () => void
  const claimed = new Promise<void>((resolve) => { entered = resolve })
  const paused = new Promise<void>((resolve) => { resume = resolve })
  const attempted: string[] = []
  const client = f.deps.clientFactory!({ apiKey: 'synthetic', projectId: f.providerProject })
  const deps = { ...f.deps, now: () => now, clientFactory: () => ({
    ...client, endSession: async (id: string) => { attempted.push(id) },
  }) }
  const delayed = new Proxy(f.prisma, {
    get(target, property, receiver) {
      if (property === '$transaction') return async (...args: unknown[]) => {
        const result = await Reflect.apply(target.$transaction, target, args)
        entered()
        await paused
        return result
      }
      return Reflect.get(target, property, receiver)
    },
  }) as PrismaClient
  try {
    const row = await f.prisma.cloudBrowser.create({ data: {
      organizationId: f.org.id, connectionId: f.connection.id, sessionKind: 'team', status: 'unknown',
      browserbaseSessionId: 'delayed-claim', expiresAt: new Date(now.getTime() - 60_000), stopRetryAt: now,
    } })
    const old = releaseCloudBrowser({ ...deps, prisma: delayed }, { browserId: row.id, releasedBy: 'reaper' })
    await claimed
    now = new Date(now.getTime() + 5 * 60_000 + 1)
    await reapExpiredCloudBrowserSessions(deps)
    resume()
    assert.equal(await old, false)
    assert.deepEqual(attempted, ['delayed-claim'])
    const final = await f.prisma.cloudBrowser.findUniqueOrThrow({ where: { id: row.id } })
    assert.equal(final.status, 'released')
    assert.equal(final.stopAttempts, 2)
  } finally {
    resume()
    await f.cleanup()
  }
})
