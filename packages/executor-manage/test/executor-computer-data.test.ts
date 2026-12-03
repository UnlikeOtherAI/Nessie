import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { canonicalExecutorPayload, type ExecutorMonitorSnapshot,
  type ExecutorSessionViewExchange } from '@nessie/schemas'
import { exchangeExecutorSessionViews, readExecutorSessionView, reportExecutorHeartbeat,
  requestExecutorSessionAction, readExecutorSessionAction, readExecutorMonitor } from '../src/index.js'
import { seedLeaseWorld, leaseTestPrisma } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'computer-data-test-only'
const snapshot = (at: string): ExecutorMonitorSnapshot => ({
  capturedAt: at, os: 'windows', processor: 'Test CPU', cpu: 23, gpu: null, history: [],
  memoryUsedBytes: 100, memoryTotalBytes: 1000, diskUsedBytes: null, diskTotalBytes: null,
  uptimeSeconds: 42, processes: [], subscriptions: [{ provider: 'codex', status: 'ready', checkedAt: at,
    account: 'private-provider@example.test', plan: 'pro', windows: [] }],
  subscriptionsIncomplete: true,
  ci: { status: 'ready', checkedAt: at, truncated: false, pullRequests: [{ repository: 'private/repository',
    number: 42, title: 'Private CI failure', url: 'https://github.com/private/repository/pull/42' }] },
})

dbTest('signed monitor intake is encrypted, monotonic, scoped and redacts personal accounts for other readers', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  const now = new Date()
  try {
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), activeConnectionEpoch: 1,
    } })
    const heartbeat = async (monitor?: ExecutorMonitorSnapshot, at = now, modern = true) => {
      const payload = { executorId: world.executorId, connectionEpoch: '1', observedAt: at.toISOString(),
        ...(modern ? { monitorVersion: 1 as const, software: {
          format: 1 as const, installedVersion: '1.0.0', sourceCommit: 'a'.repeat(40), automatic: false,
          channel: 'stable' as const, phase: 'idle' as const, canInstall: false,
        } } : {}), ...(monitor ? { monitor } : {}) }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
        keys.privateKey).toString('base64url')
      return reportExecutorHeartbeat(prisma, { ...payload, signature }, at, secret)
    }
    assert.equal((await heartbeat(snapshot(now.toISOString()))).monitorRequest, null)
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })).monitorCiphertext, null,
      'unsolicited samples never reach storage')
    assert.equal('monitorRequest' in await heartbeat(undefined, now, false), false,
      'an older daemon keeps the original strict response shape')
    const requested = await readExecutorMonitor(prisma, secret, world.holderContext, world.executorId, now)
    assert.equal(requested?.snapshot, null)
    await heartbeat(snapshot(now.toISOString()))
    const stored = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    assert(!stored.monitorCiphertext?.includes('private-provider'))
    assert(!stored.monitorCiphertext?.includes('private/repository'))
    assert.equal((await readExecutorMonitor(prisma, secret, world.holderContext,
      world.executorId, now))?.snapshot?.ci, undefined, 'legacy CI is discarded for the pairing owner too')
    const owner = await readExecutorMonitor(prisma, secret, world.holderContext, world.executorId, now)
    assert.equal(owner?.snapshot?.subscriptions[0]?.account, 'private-provider@example.test')
    const other = await readExecutorMonitor(prisma, secret, world.adminContext, world.executorId, now)
    assert.equal(other?.snapshot?.cpu, 23)
    assert.deepEqual(other?.snapshot?.subscriptions, [])
    assert.equal(other?.subscriptionsVisible, false)
    assert.equal(other?.snapshot?.ci, undefined, 'computer access does not disclose its owner’s private CI')
    assert.equal(other?.snapshot?.subscriptionsIncomplete, undefined)
    const old = { ...snapshot(new Date(now.getTime() - 1000).toISOString()), cpu: 99 }
    await heartbeat(old)
    assert.equal((await readExecutorMonitor(prisma, secret, world.holderContext,
      world.executorId, now))?.snapshot?.cpu, 23)
    await assert.rejects(heartbeat(snapshot(new Date(now.getTime() + 10_000).toISOString())), /future|stale/i)
    const foreign = { ...world.holderContext, tenant: { ...world.holderContext.tenant, teamId: randomUUID() } }
    assert.equal(await readExecutorMonitor(prisma, secret, foreign, world.executorId, now), null)
    const expiredAt = new Date(now.getTime() + 16_000)
    assert.equal((await heartbeat({ ...snapshot(expiredAt.toISOString()), cpu: 99 }, expiredAt)).monitorRequest, null)
    assert.equal((await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } }))
      .monitorObservedAt?.toISOString(), now.toISOString(), 'expired demand cannot update the stored snapshot')
    await readExecutorMonitor(prisma, secret, world.holderContext, world.executorId, expiredAt)
    await readExecutorMonitor(prisma, secret, world.adminContext, world.executorId, now)
    assert.equal((await heartbeat(undefined, expiredAt)).monitorRequest?.expiresAt,
      new Date(expiredAt.getTime() + 15_000).toISOString(), 'an earlier viewer cannot shorten another viewer\'s lease')
    assert.equal((await readExecutorMonitor(prisma, secret, world.holderContext,
      world.executorId, new Date(now.getTime() + 70_000)))?.stale, true)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

dbTest('paged inventories reconcile only complete batches and conversation-only ciphertext expires', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  const now = new Date()
  const ownerKey = 'sha256:' + 'a'.repeat(64)
  const sessionId = randomUUID()
  const ids = Array.from({ length: 64 }, () => randomUUID())
  try {
    await prisma.teamMember.create({ data: { teamId: world.holderContext.tenant.teamId!, userId: world.holderId } })
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), activeConnectionEpoch: 1,
    } })
    const exchange = (body: Partial<ExecutorSessionViewExchange>, time = now) => {
      const payload = { executorId: world.executorId, connectionEpoch: '1', observedAt: time.toISOString(), frames: [], ...body }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload)),
        keys.privateKey).toString('base64url')
      return exchangeExecutorSessionViews(prisma, secret, { ...payload, signature }, time)
    }
    const row = (id: string) => ({ sessionId: id, ownerKey, title: 'Task', agent: 'codex' as const, root: 'work',
      status: 'working' as const, updatedAt: now.toISOString() })
    await exchange({ sessions: [{ ...row(sessionId), turn: 6, totalCostUsd: 1.42 }] })
    const read = () => readExecutorSessionView(prisma, secret, world.holderContext,
      { executorId: world.executorId, sessionId }, now)
    await exchange({ sessions: [], inventory: { id: randomUUID(), observedAt: now.toISOString(), complete: true } })
    assert.equal((await read()).session.status, 'working', 'a legacy final page cannot prove the session closed')
    const oldScan = { id: randomUUID(), observedAt: now.toISOString(), complete: true, scanComplete: true }
    await exchange({ sessions: [], inventory: oldScan })
    await exchange({ sessions: [{ ...row(sessionId), status: 'closed' }], inventory: oldScan })
    assert.equal((await read()).session.status, 'working', 'an older scan checked neither the state nor its journal')
    const conflict = { id: randomUUID(), observedAt: now.toISOString(), complete: false, verifiedScanComplete: true }
    const foreignRow = { ...row(sessionId), ownerKey: 'sha256:' + 'b'.repeat(64),
      title: 'Other ticket', status: 'closed' as const, turn: 99 }
    await exchange({ sessions: [foreignRow], inventory: conflict })
    await exchange({ sessions: [], inventory: { ...conflict, complete: true } })
    const retained = (await read()).session
    assert.equal(retained.status, 'working')
    assert.equal(retained.turn, 6)
    assert.equal(retained.title, 'Task')
    const batch = { id: randomUUID(), observedAt: now.toISOString(), complete: false }
    await exchange({ sessions: ids.slice(0, 32).map(row), inventory: batch })
    assert.equal((await read()).session.status, 'working', 'a partial batch must not close absent work')
    assert.equal((await read()).session.turn, 6)
    assert.equal((await read()).session.totalCostUsd, 1.42)
    await exchange({ sessions: ids.slice(32).map(row),
      inventory: { ...batch, complete: true, verifiedScanComplete: true } })
    assert.equal((await read()).session.status, 'closed')
    assert.equal(await prisma.executorHostSession.count({
      where: { executorId: world.executorId, status: 'working' },
    }), 64)
    const conversation = { messages: [], truncated: false, capturedAt: now.toISOString(), sendMode: 'managed' as const,
      canInterrupt: false }
    await exchange({ frames: [{ sessionId, ownerKey, screen: null, conversation }] })
    assert.equal((await read()).conversation?.sendMode, 'managed')
    await exchange({}, new Date(now.getTime() + 31_000))
    assert.equal((await prisma.executorHostSession.findUniqueOrThrow({
      where: { executorId_sessionId: { executorId: world.executorId, sessionId } },
    })).conversationCiphertext, null)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})

dbTest('human input uses live owner standing, encrypted idempotent requests and signed delivery receipts', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const keys = generateKeyPairSync('ed25519')
  const now = new Date()
  const sessionId = randomUUID()
  const input = { executorId: world.executorId, sessionId }
  const body = { id: randomUUID(), kind: 'managed' as const, message: 'Oprav chybu' }
  const teamId = world.holderContext.tenant.teamId!
  try {
    await prisma.teamMember.create({ data: { teamId, userId: world.holderId } })
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), activeConnectionEpoch: 1,
    } })
    const ownerKey = 'sha256:' + 'a'.repeat(64)
    await prisma.executorHostSession.create({ data: { ...input, ownerKey, title: 'Chat', agent: 'codex', root: 'work',
      status: 'waiting_for_input', reportedAt: now, requestedUntil: new Date(now.getTime() + 30_000) } })
    const exchange = (extra: Partial<ExecutorSessionViewExchange>) => {
      const payload = { executorId: world.executorId, connectionEpoch: '1',
        observedAt: now.toISOString(), frames: [], conversationVersion: 1 as const, ...extra }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload)),
        keys.privateKey).toString('base64url')
      return exchangeExecutorSessionViews(prisma, secret, { ...payload, signature }, now)
    }
    // A frame is accepted only for an actual viewer's current demand lease.
    await readExecutorSessionView(prisma, secret, world.holderContext, input, now)
    await exchange({ frames: [{ sessionId, ownerKey, screen: null, conversation: {
      messages: [], truncated: false, capturedAt: now.toISOString(), sendMode: 'managed', canInterrupt: true,
    } }] })
    const request = (value = body) => requestExecutorSessionAction(prisma, secret, world.holderContext,
      input, value, now)
    await assert.rejects(requestExecutorSessionAction(prisma, secret, world.adminContext, input, body),
      /Session not found/)
    assert.equal((await request()).state, 'pending')
    assert.equal((await request()).id, body.id)
    await assert.rejects(request({ ...body, message: 'different' }), /unavailable/)
    const stored = await prisma.executorSessionAction.findUniqueOrThrow({ where: { id: body.id } })
    assert(!stored.payloadCiphertext?.includes('Oprav'))
    assert.equal((await exchange({})).actions?.[0]?.message, 'Oprav chybu')
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId: world.holderId } } })
    assert.equal((await exchange({})).actions?.length, 0, 'revoked standing stops dispatch')
    await exchange({ receipts: [{ id: body.id, state: 'accepted', code: 'input_queued' }] })
    assert.equal((await readExecutorSessionAction(prisma, world.holderContext, input, body.id, now)).state,
      'accepted')
    const receipt = await prisma.executorSessionAction.findUniqueOrThrow({ where: { id: body.id } })
    assert.equal(receipt.payloadCiphertext, null)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
