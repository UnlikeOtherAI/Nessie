import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import websocket from '@fastify/websocket'
import { createPgListener } from '@nessie/runtime'
import { EXECUTOR_DAEMON_SOCKET_PATH, type ExecutorDaemonWakeTopic } from '@nessie/schemas'
import Fastify from 'fastify'

import {
  attachmentTestPrisma, seedAttachmentWorld, type AttachmentWorld,
} from '../../packages/executor-manage/test/command-attachment-fixture.js'
import { registerExecutorDaemonSocketRoute } from '../src/routes/executor-daemon-socket-route.js'
import { createExecutorDaemonWakeHub } from '../src/services/executor-daemon-wake.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const withWorld = async (run: (world: AttachmentWorld) => Promise<void>) => {
  const prisma = attachmentTestPrisma()
  const world = await seedAttachmentWorld(prisma)
  try { await run(world) } finally {
    try {
      await prisma.executorCodingSessionCloseRequest.deleteMany({ where: { executorId: world.executorId } })
      await prisma.executorHostSession.deleteMany({ where: { executorId: world.executorId } })
      await world.cleanup()
    } finally { await prisma.$disconnect() }
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** One API replica: its own LISTEN connection and hub, with a stand-in socket per executor it holds. */
const replica = (executorIds: string[]) => {
  const listener = createPgListener(process.env.DATABASE_URL as string)
  const hub = createExecutorDaemonWakeHub({ listener })
  const wakes = new Map<string, Array<{ topics: readonly ExecutorDaemonWakeTopic[]; viewer: boolean }>>()
  for (const executorId of executorIds) {
    wakes.set(executorId, [])
    hub.add({ executorId, connectionEpoch: 1n, close: () => undefined,
      wake: (topics, viewer) => { wakes.get(executorId)!.push({ topics, viewer }) } })
  }
  return { wakes, close: async () => { hub.close(); await listener.close() } }
}

dbTest('the doorbell triggers wake the replica holding the executor, at commit, and nobody else', async () => {
  await withWorld(async (world) => {
    const { prisma, executorId } = world
    const left = replica([executorId])
    const otherExecutor = randomUUID()
    const right = replica([otherExecutor])
    try {
      // Let both LISTEN connections take effect before anything is written. A
      // LISTEN taking effect may have missed a notification, so it wakes every
      // socket for every topic once; then the slate is clean.
      await pause(1_000)
      const mine = left.wakes.get(executorId)!
      for (const wakes of [mine, right.wakes.get(otherExecutor)!]) {
        assert.deepEqual(wakes, [{ topics: ['commands', 'session_views', 'heartbeat'], viewer: false }])
        wakes.length = 0
      }
      await world.createCommand('leased')
      const sessionId = randomUUID()
      await prisma.executorHostSession.create({ data: {
        executorId, sessionId, ownerKey: `sha256:${'a'.repeat(64)}`, title: 'Fix the build', agent: 'codex',
        root: 'work', status: 'working', reportedAt: new Date(), requestedUntil: new Date(0),
      } })
      await prisma.executorCodingSessionCloseRequest.create({ data: {
        executorId, ownerKey: `sha256:${'a'.repeat(64)}`, sessionId, reason: 'person',
      } })
      const now = Date.now()
      await prisma.executor.update({ where: { id: executorId }, data: { monitorRequestedUntil: new Date(now + 15_000) } })
      await prisma.executor.update({ where: { id: executorId }, data: { monitorRequestedUntil: new Date(now + 16_000) } })
      const view = (offsetMs: number) => prisma.executorHostSession.update({
        where: { executorId_sessionId: { executorId, sessionId } },
        data: { requestedUntil: new Date(now + offsetMs) },
      })
      await view(30_000)
      await view(30_500) // within a second of the last read: rings nothing
      await view(32_000)
      await prisma.$transaction(async (tx) => {
        await tx.executorSessionAction.create({ data: {
          id: randomUUID(), executorId, sessionId, userId: world.holderId, organizationId: world.organizationId,
          teamId: world.teamId, origin: {}, kind: 'interrupt', fingerprint: 'f', expiresAt: new Date(now + 60_000),
        } })
        await pause(200)
        assert.equal(mine.filter((wake) => wake.topics.includes('session_views') && !wake.viewer).length, 0,
          'nothing rings before the transaction commits')
      })
      await pause(500)
      assert.deepEqual(mine.map((wake) => [wake.topics.join(','), wake.viewer]), [
        ['commands', false],
        ['heartbeat', false],
        ['heartbeat', false], // monitor opened; renewing it did not create another stream
        ['session_views', true],
        ['session_views', true],
        ['session_views', false],
      ])
      assert.deepEqual(right.wakes.get(otherExecutor), [], 'the other replica holds no socket of this executor')
    } finally {
      await left.close()
      await right.close()
    }
  })
})

dbTest('the socket admits exactly what the commands poll admits', async (t) => {
  await withWorld(async (world) => {
    const listener = createPgListener(process.env.DATABASE_URL as string)
    const hub = createExecutorDaemonWakeHub({ listener })
    const app = Fastify()
    await app.register(websocket)
    registerExecutorDaemonSocketRoute(app, { prisma: world.prisma, executorDaemonWake: hub } as never)
    await app.ready()
    t.after(async () => { hub.close(); await listener.close(); await app.close() })
    const attempt = async (credential: Record<string, unknown>) => {
      const socket = await app.injectWS(EXECUTOR_DAEMON_SOCKET_PATH)
      const frames: unknown[] = []
      const outcome = new Promise<{ code: number } | { frame: unknown }>((resolve) => {
        socket.on('message', (raw: Buffer) => { frames.push(JSON.parse(raw.toString())); resolve({ frame: frames[0] }) })
        socket.on('close', (code: number) => { socket.terminate(); resolve({ code }) })
      })
      socket.send(JSON.stringify({ type: 'connect', ...credential }))
      const result = await outcome
      socket.terminate()
      return result
    }
    const poll = world.signedPoll()
    const credential = { executorId: poll.executorId, connectionEpoch: poll.connectionEpoch,
      observedAt: poll.observedAt, signature: poll.signature }
    assert.deepEqual(await attempt(credential), { frame: { type: 'ready', pollSeconds: 15 } })
    assert.deepEqual(await attempt({ ...credential, signature: 'A'.repeat(86) }), { code: 4401 },
      'a forged signature')
    assert.deepEqual(await attempt({ ...credential, connectionEpoch: '0' }), { code: 4401 }, 'a fenced epoch')
    assert.deepEqual(await attempt({ ...credential, observedAt: new Date(Date.now() - 3_600_000).toISOString() }),
      { code: 4401 }, 'a stale credential')
    await world.prisma.executor.update({ where: { id: world.executorId }, data: { status: 'paused' } })
    const fresh = world.signedPoll()
    assert.deepEqual(await attempt({ executorId: fresh.executorId, connectionEpoch: fresh.connectionEpoch,
      observedAt: fresh.observedAt, signature: fresh.signature }), { code: 4401 }, 'a paused computer')
  })
})
