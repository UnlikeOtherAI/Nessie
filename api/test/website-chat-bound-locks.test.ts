import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import type { LightMyRequestResponse } from 'fastify'
import { lockWebsiteChatEndpoint } from '../src/services/comms/website-chat/widget-record.js'
import { send } from './website-chat-admin-fixture.js'
import { withWebsiteChatBoundFixture } from './website-chat-bound-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('an HTTP patch waiting on the endpoint lock refuses a changed actor epoch without provider I/O under lock', async () =>
  withWebsiteChatBoundFixture(async f => {
    let release!: () => void
    let acquired!: (pid: number) => void
    let acquisitionFailed!: (error: unknown) => void
    const held = new Promise<number>((resolve, reject) => { acquired = resolve; acquisitionFailed = reject })
    const proceed = new Promise<void>(resolve => { release = resolve })
    const holder = f.prisma.$transaction(async tx => {
      await lockWebsiteChatEndpoint(tx, f.endpoint.id)
      const [row] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`
      assert.ok(row)
      acquired(row.pid)
      await proceed
    }, { timeout: 15_000 }).catch(error => { acquisitionFailed(error); throw error })
    const controller = new AbortController()
    const deadline = delay(10_000, undefined, { signal: controller.signal }).then(() => {
      throw new Error('WebsiteChat endpoint lock was not acquired within the harness deadline')
    })
    let request: Promise<LightMyRequestResponse> | undefined
    try {
      const holderPid = await Promise.race([held, deadline])
      controller.abort()
      request = f.admin.inject(send('PATCH', `/api/comms/website-chat/${f.endpoint.id}`,
        { revision: 0, label: 'Must not save after revocation' }))
      // Start the inject thenable before looking for its actual PostgreSQL waiter.
      const response = request.then(value => value)
      const waitUntil = Date.now() + 5_000
      let blocked = false
      while (Date.now() < waitUntil) {
        const [row] = await f.prisma.$queryRaw<Array<{ blocked: boolean }>>`
          SELECT EXISTS(SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND ${holderPid} = ANY(pg_blocking_pids(pid))) AS blocked
        `
        if (row?.blocked) { blocked = true; break }
        await delay(10)
      }
      assert.ok(blocked, 'the HTTP mutation must actually wait for this fixture endpoint lock')
      await f.prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
        organizationId: f.organizationId, userId: f.userId, productSlug: 'nessie',
      } }, data: { uoaTokenVersion: 2 } })
      const reads = f.state.paths.length
      release()
      const refused = await response
      assert.equal(refused.statusCode, 403, refused.body)
      assert.equal(f.state.paths.length, reads, 'the under-lock recheck must not call UOA')
      assert.equal((await f.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
        where: { endpointId: f.endpoint.id },
      })).revision, 0)
      assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: f.endpoint.id } })).label, 'Website')
    } finally {
      controller.abort()
      release()
      await Promise.allSettled([holder, request, deadline])
    }
  }))
