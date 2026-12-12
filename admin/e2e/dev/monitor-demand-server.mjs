import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { createPgListener } from '@nessie/runtime'
import { leaseTestPrisma, seedLeaseWorld } from '../../../packages/executor-manage/test/lease-fixture.ts'
import { registerExecutorDaemonRoutes } from '../../../api/src/routes/executor-daemon-routes.ts'
import { registerExecutorMonitorRoute } from '../../../api/src/routes/executor-monitor.ts'
import { createExecutorDaemonWakeHub } from '../../../api/src/services/executor-daemon-wake.ts'
import { startComputerMonitor } from '../../../executor/src/computer-monitor.ts'
import { heartbeatExecutor } from '../../../executor/src/daemon-connection.ts'
import { createDaemonCadence } from '../../../executor/src/daemon-cadence.ts'
import { ExecutorDaemonDoorbell } from '../../../executor/src/daemon-doorbell.ts'
import { createNonOverlappingExecutorTask } from '../../../executor/src/daemon-tasks.ts'
import { API_PORT, API_URL } from '../navigation/lib/config.mjs'

/** Actual Windows collector, signed HTTP intake and database wake; identities are isolated fixtures. */
export const startMonitorDemandServer = async () => {
  assert.match(process.env.DATABASE_URL ?? '', /monitor_demand/, 'use an isolated monitor_demand database')
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { pairingOwner: 'holder', scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  await prisma.executor.update({ where: { id: world.executorId }, data: {
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    activeConnectionEpoch: 1,
  } })
  const listener = createPgListener(process.env.DATABASE_URL)
  const hub = createExecutorDaemonWakeHub({ listener })
  const app = Fastify({ logger: false })
  await app.register(websocket)
  const deps = { prisma, encryptionKeyRing: 'isolated-monitor-demand-only', executorDaemonWake: hub,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => world.holderContext, requireUserActor: () => true }
  registerExecutorDaemonRoutes(app, deps)
  registerExecutorMonitorRoute(app, deps)
  const stats = { reads: 0, inventoryReads: 0, uploads: [], snapshots: [], heartbeats: 0, ready: false, errors: [] }
  app.addHook('onResponse', async (request) => {
    if (request.url.endsWith('/monitor')) stats.reads += 1
    if (request.url.split('?')[0] === '/api/v1/executors') stats.inventoryReads += 1
  })
  app.get('/health', async () => ({ ok: true }))
  app.get('/api/v1/executors', async () => ({ data: [{ id: world.executorId, label: 'Maxis monitor verification',
    status: 'online', scope: { kind: 'private', organizationId: world.organizationId },
    profiles: ['coding_session'], authorizationRevision: 1, viewerAccess: { kind: 'owner' },
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }] }))
  await app.listen({ host: '127.0.0.1', port: API_PORT })
  assert.equal((await fetch(`${API_URL}/health`)).status, 200)

  const state = { apiBaseUrl: API_URL, executorId: world.executorId, connectionEpoch: '1',
    machinePrivateKey: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url') }
  // Provider discovery is deliberately disabled; no personal CLI or inference runs in this journey.
  const monitor = startComputerMonitor('unused', { enabled: async () => false })
  const startedAt = Date.now()
  const api = { heartbeat: async (base, input) => {
    stats.heartbeats += 1
    if (input.monitor) stats.uploads.push({ at: Date.now(), snapshot: input.monitor })
    const response = await fetch(`${base}/api/executor-daemon/heartbeat`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
      signal: AbortSignal.timeout(10_000),
    })
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body))
    return body.data
  } }
  let cadence
  const heartbeat = createNonOverlappingExecutorTask(async () => {
    try {
      await heartbeatExecutor(state, undefined, () => monitor.connected(true), undefined, api,
        { status: { format: 1, installedVersion: '1.0.0', sourceCommit: 'a'.repeat(40), automatic: false,
          channel: 'stable', phase: 'idle', canInstall: false }, onRequest: () => undefined }, monitor.current(), request => {
          if (monitor.request(request)) cadence.wake(['heartbeat'])
        })
    } catch (error) { monitor.connected(false); stats.errors.push(String(error)) }
  })
  const noop = { run: async () => undefined, current: () => null }
  cadence = createDaemonCadence({ commands: noop, sessions: noop, heartbeat,
    sessionsHot: () => false, monitorHot: monitor.watching })
  const doorbell = new ExecutorDaemonDoorbell({ state: () => state,
    onReady: poll => { stats.ready = true; cadence.ready(poll) },
    onDown: () => { stats.ready = false; cadence.down() }, onWake: topics => cadence.wake(topics) })
  const tick = setInterval(() => cadence.tick(), 250)
  cadence.wake(['heartbeat'])
  doorbell.start()
  return {
    stats, monitor, startedAt, executorId: world.executorId, prisma,
    stop: async () => {
      clearInterval(tick)
      doorbell.stop()
      await monitor.stop()
      await heartbeat.current()
      hub.close()
      await listener.close()
      await app.close()
      await world.cleanup()
      await prisma.$disconnect()
    },
  }
}
