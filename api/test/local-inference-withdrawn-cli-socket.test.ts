import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import type { WebSocket } from '@fastify/websocket'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { LOCAL_INFERENCE_WAKE_CHANNEL } from '@nessie/runtime'
import {
  LOCAL_INFERENCE_SOCKET_REFUSED,
  type LocalInferenceServerSocketMessage,
} from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { classifyLocalInferenceHostSocket } from '../src/services/local-inference-daemon-auth.js'
import { attachLocalInferenceDaemonSocket } from '../src/services/local-inference-daemon-socket.js'
import { createLocalInferenceRelayHub } from '../src/services/local-inference-wake.js'
import { KEY_RING, machineKeys, manualListener } from './local-inference-socket-harness.js'

const flushAsync = async (): Promise<void> => {
  await new Promise<void>((resolve) => setImmediate(resolve))
  await new Promise<void>((resolve) => setTimeout(resolve, 10))
}

class FakeSocket extends EventEmitter {
  readyState = 1
  bufferedAmount = 0
  sent: string[] = []
  closed: Array<{ code: number; reason: string }> = []
  terminated = false

  send(data: string): void {
    this.sent.push(data)
  }

  ping(): void {
    // Driven directly via emit('pong') in tests.
  }

  close(code: number, reason: string): void {
    this.readyState = 3
    this.closed.push({ code, reason })
    this.emit('close')
  }

  terminate(): void {
    this.readyState = 3
    this.terminated = true
    this.emit('close')
  }
}

test('classifyLocalInferenceHostSocket distinguishes CLI withdrawal from revocation and superseding', () => {
  const withdrawnAt = new Date('2026-12-26T15:00:00.000Z')
  const revokedAt = new Date('2026-12-26T15:05:00.000Z')

  assert.equal(
    classifyLocalInferenceHostSocket(
      { revokedAt: null, connectionEpoch: 3, role: 'local_cli', cliWithdrawnAt: null },
      3,
    ),
    'active',
  )
  assert.equal(
    classifyLocalInferenceHostSocket(
      { revokedAt: null, connectionEpoch: 4, role: 'local_cli', cliWithdrawnAt: withdrawnAt },
      3,
    ),
    'withdrawn_draining',
  )
  assert.equal(
    classifyLocalInferenceHostSocket(
      { revokedAt: null, connectionEpoch: 4, role: 'local_cli', cliWithdrawnAt: null },
      3,
    ),
    'closed',
    're-offering a CLI host supersedes the pre-withdrawal socket',
  )
  assert.equal(
    classifyLocalInferenceHostSocket(
      { revokedAt: null, connectionEpoch: 5, role: 'local_cli', cliWithdrawnAt: withdrawnAt },
      3,
    ),
    'closed',
    'a second withdrawal cycle supersedes an older pre-withdrawal socket',
  )
  assert.equal(
    classifyLocalInferenceHostSocket(
      { revokedAt, connectionEpoch: 4, role: 'local_cli', cliWithdrawnAt: withdrawnAt },
      3,
    ),
    'closed',
    'revoking a withdrawn CLI host closes the socket immediately',
  )
  assert.equal(
    classifyLocalInferenceHostSocket(
      { revokedAt: null, connectionEpoch: 4, role: 'local_weights', cliWithdrawnAt: null },
      3,
    ),
    'closed',
    'a superseded non-CLI host epoch closes immediately',
  )
  assert.equal(classifyLocalInferenceHostSocket(null, 3), 'closed')
})

test('createLocalInferenceRelayHub keeps a withdrawn CLI socket open to drain without admitting new work', async () => {
  const listener = manualListener()
  const orgId = randomUUID()
  const cliHostId = randomUUID()
  const weightsHostId = randomUUID()
  const attemptId = randomUUID()
  const withdrawnAt = new Date('2026-12-26T15:00:00.000Z')

  let cliRow: {
    id: string; revokedAt: Date | null; connectionEpoch: number; role: string; cliWithdrawnAt: Date | null
  } = { id: cliHostId, revokedAt: null, connectionEpoch: 4, role: 'local_cli', cliWithdrawnAt: withdrawnAt }
  const weightsRow = {
    id: weightsHostId, revokedAt: null, connectionEpoch: 2, role: 'local_weights', cliWithdrawnAt: null,
  }
  const queuedQueries: string[][] = []
  let cancelledInDb = false

  const prisma = {
    localInferenceHost: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        [cliRow, weightsRow].filter((row) => where.id.in.includes(row.id)),
      findUnique: async () => ({ organizationId: orgId }),
    },
    localInferenceAttempt: {
      findMany: async ({ where }: { where: { hostId: { in: string[] }; state?: unknown } }) => {
        if (where.state !== 'queued') return []
        queuedQueries.push(where.hostId.in)
        return where.hostId.in.map((hostId) => ({ hostId }))
      },
    },
    $queryRaw: async () => (cancelledInDb
      ? [{
          id: attemptId,
          host_id: cliHostId,
          state: 'cancelled',
          deadline_at: new Date(Date.now() + 60_000),
          run_status: 'running',
          cancel_requested_at: new Date(),
        }]
      : []),
  } as unknown as PrismaClient

  const hub = createLocalInferenceRelayHub({ listener, prisma, workerSecret: null, reconcileIntervalMs: 3_600_000 })
  const cliPushed: LocalInferenceServerSocketMessage[] = []
  const cliStopped: Array<{ attemptId: string; state: string }> = []
  const cliClosed: Array<{ code: number; reason: string }> = []
  const weightsClosed: Array<{ code: number; reason: string }> = []

  hub.addHost({
    connectionEpoch: 3,
    hostId: cliHostId,
    organizationId: orgId,
    resourceId: () => null,
    push: (msg) => { cliPushed.push(msg) },
    stop: (id, state) => { cliStopped.push({ attemptId: id, state }) },
    trackedAttemptIds: () => [attemptId],
    close: (code, reason) => { cliClosed.push({ code, reason }) },
  })
  hub.addHost({
    connectionEpoch: 1,
    hostId: weightsHostId,
    organizationId: orgId,
    resourceId: () => null,
    push: () => undefined,
    stop: () => undefined,
    trackedAttemptIds: () => [],
    close: (code, reason) => { weightsClosed.push({ code, reason }) },
  })

  try {
    await hub.reconcile()

    assert.equal(weightsClosed.length, 1, 'superseded local_weights socket closes')
    assert.equal(weightsClosed[0]?.code, LOCAL_INFERENCE_SOCKET_REFUSED)
    assert.deepEqual(cliClosed, [], 'withdrawn local_cli socket stays open to finish in-flight attempts')
    assert.deepEqual(queuedQueries, [], 'withdrawn local_cli host is excluded from queued work announcements')
    assert.deepEqual(cliPushed, [])

    listener.emit(LOCAL_INFERENCE_WAKE_CHANNEL, JSON.stringify({
      event: 'queued', hostId: cliHostId, resourceId: null, attemptId: randomUUID(),
    }))
    await flushAsync()
    assert.deepEqual(cliPushed, [], 'queued wake notifications are suppressed while draining')

    cancelledInDb = true
    await hub.reconcile()
    assert.deepEqual(cliStopped, [{ attemptId, state: 'cancelled' }], 'tracked attempts still reconcile cancellations')
    assert.deepEqual(cliClosed, [])

    // Once re-offered (cliWithdrawnAt cleared while epoch stays 4), the pre-withdrawal socket is superseded.
    cliRow = { ...cliRow, cliWithdrawnAt: null }
    await hub.reconcile()
    assert.equal(cliClosed.length, 1, 're-offered CLI host closes the superseded pre-withdrawal socket')
    assert.equal(cliClosed[0]?.code, LOCAL_INFERENCE_SOCKET_REFUSED)
  } finally {
    await hub.close()
  }
})

test(
  'attachLocalInferenceDaemonSocket pong preserves withdrawn CLI lease renewal until revoked or re-offered',
  async () => {
  const keys = machineKeys()
  const orgId = randomUUID()
  const hostId = randomUUID()
  const executorId = randomUUID()
  const userId = randomUUID()
  const attemptId = randomUUID()
  const challenge = 'c'.repeat(43)
  const deadlineAt = new Date(Date.now() + 120_000)

  let hostRow: {
    id: string
    organizationId: string
    custodianUserId: string
    executorId: string
    connectionEpoch: number
    publicKey: null
    publicKeyFingerprint: null
    role: string
    cliWithdrawnAt: Date | null
    personalDelegationId: null
    personalProfileId: null
    personalTeamId: null
    revokedAt: Date | null
    transport: 'executor'
    inferenceResourceId: null
  } = {
    id: hostId,
    organizationId: orgId,
    custodianUserId: userId,
    executorId,
    connectionEpoch: 3,
    publicKey: null,
    publicKeyFingerprint: null,
    role: 'local_cli',
    cliWithdrawnAt: null,
    personalDelegationId: null,
    personalProfileId: null,
    personalTeamId: null,
    revokedAt: null,
    transport: 'executor',
    inferenceResourceId: null,
  }
  const leaseRenewals: Array<{ hostEpoch?: number; ids?: string[] }> = []

  const prisma = {
    localInferenceHost: {
      findFirst: async () => hostRow,
      findUnique: async () => ({ inferenceResourceId: null }),
    },
    executor: {
      findFirst: async () => ({ activeConnectionEpoch: 7n, id: executorId, machinePublicKey: keys.publicKey }),
    },
    localInferenceChallenge: {
      updateMany: async () => ({ count: 1 }),
    },
    localInferenceAttempt: {
      findMany: async () => [{ id: attemptId, deadlineAt, dispatchFence: 1, firstFrameAt: null }],
      updateMany: async ({ where }: { where: { hostEpoch?: number; id?: { in: string[] } } }) => {
        leaseRenewals.push({ hostEpoch: where.hostEpoch, ids: where.id?.in })
        return { count: 1 }
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(prisma),
  } as unknown as PrismaClient

  const hub = createLocalInferenceRelayHub({
    listener: manualListener(), prisma, workerSecret: null, reconcileIntervalMs: 3_600_000,
  })
  const socket = new FakeSocket()
  attachLocalInferenceDaemonSocket(socket as unknown as WebSocket, {
    encryptionKeyRing: KEY_RING,
    hub,
    prisma,
    connectTimeoutMs: 60_000,
    pingIntervalMs: 60_000,
  })

  try {
    const envelope = signLocalInferenceEnvelope({
      body: { challenge },
      machinePrivateKey: keys.privateKey,
      header: {
        connectionEpoch: '3',
        executorConnectionEpoch: '7',
        hostId,
        organizationId: orgId,
        protocolVersion: 1,
        purpose: 'claim',
        sentAt: new Date().toISOString(),
        sequence: 1,
      },
    })
    socket.emit('message', Buffer.from(JSON.stringify({ type: 'connect', challenge, envelope })), false)
    await flushAsync()
    assert.ok(socket.sent.some((raw) => JSON.parse(raw).type === 'connected'), 'socket handshook')

    // Withdraw the CLI engine (epoch 3 -> 4, cliWithdrawnAt set, revokedAt still null).
    hostRow = { ...hostRow, connectionEpoch: 4, cliWithdrawnAt: new Date() }
    socket.emit('pong')
    await flushAsync()
    assert.deepEqual(socket.closed, [], 'withdrawn CLI socket stays open across pong')
    assert.deepEqual(leaseRenewals, [{ hostEpoch: 3, ids: [attemptId] }], 'existing epoch-3 attempt lease renews')

    // Revoking the host closes the draining socket and stops lease renewal.
    hostRow = { ...hostRow, revokedAt: new Date() }
    socket.emit('pong')
    await flushAsync()
    assert.equal(socket.closed.length, 1, 'revoked CLI host closes on next pong')
    assert.equal(socket.closed[0]?.code, LOCAL_INFERENCE_SOCKET_REFUSED)
    assert.equal(leaseRenewals.length, 1, 'no lease renewal after revocation')
  } finally {
    await hub.close()
  }
})
