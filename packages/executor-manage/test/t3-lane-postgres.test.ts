import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { T3_SOURCE_COMMIT, decodeExecutorT3LaneOperation, encodeExecutorT3LaneOperation } from '@nessie/schemas/t3-session'
import { t3BrokerFixture } from './t3-broker.fixture.js'
import { createT3BrokerAuthorization } from '../src/t3-session/broker/authority.js'
import { exchangeExecutorT3Operations } from '../src/t3-session/broker/exchange.js'
import { sweepT3Broker } from '../src/t3-session/broker/sweep.js'
import { resolveT3BrokerRouting } from '../src/t3-session/broker/routing.js'
import { createT3RuntimeLease } from '../src/t3-session/broker/runtime-lease.js'
import { authorizeExecutorDaemonControlCallInTransaction } from '../src/executor-daemon.js'
import { prepareT3CatalogOffer } from '../src/t3-session/broker/catalog-offer.js'
import { encryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { t3RelayDigest } from '../src/t3-session/broker/crypto.js'
import type { T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import { completeT3CatalogPublicationInTransaction, writeT3CatalogPageInTransaction }
  from '../src/t3-session/source-index/publication-store.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('persisted catalog offer cannot issue or replay a lease from a caller-authored admission', async t => {
  const f = await t3BrokerFixture(t)
  const deps = { encryptionKeyRing: 'synthetic-encryption-key' }
  const request = decodeExecutorT3LaneOperation({ transportVersion: 1, protocolVersion: 2,
    sourceRevision: T3_SOURCE_COMMIT, executorId: f.executorId, environmentId: f.environmentId,
    connectionEpoch: '1', runtimeGeneration: 'held:fixture', correlationId: randomUUID(), relayOrdinal: 0,
    kind: 'request', method: 'orchestration.getThreadTitles', input: { threadIds: [f.threadId] } })
  const encoded = encodeExecutorT3LaneOperation(request)
  const digest = t3RelayDigest(deps.encryptionKeyRing, encoded)
  const admission = { request, purpose: 'read',
    deadline: new Date(Date.now() + 30_000).toISOString() } as T3OperationAdmission
  for (const saved of [false, true]) {
    const row = await f.prisma.executorT3Relay.create({ data: { executorId: f.executorId,
      environmentId: f.environmentId, correlationId: request.correlationId, connectionEpoch: 1n,
      readerId: randomUUID(), runtimeGeneration: request.runtimeGeneration, stream: false,
      state: saved ? 'offered' : 'queued',
      authorityReference: { fixture: 'not-an-authority' }, requestDigest: digest.digest,
      fingerprintKeyVersion: digest.version, requestCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing,
        { request: encoded, ...(saved ? { catalogLeases: [{ token: 'made-up' }] } : {}) }),
      createdAt: f.now, expiresAt: new Date(f.now.getTime() + 30_000) } })
    const key = { executorId_environmentId_correlationId: { executorId: row.executorId,
      environmentId: row.environmentId, correlationId: row.correlationId } }
    await assert.rejects(f.prisma.$transaction(tx => prepareT3CatalogOffer(tx, deps, row, admission, request)),
      { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
    const after = await f.prisma.executorT3Relay.findUniqueOrThrow({ where: key })
    assert.equal(after.requestCiphertext, row.requestCiphertext)
    assert.deepEqual(after.expiresAt, row.expiresAt)
    assert.equal(after.state, row.state)
    await f.prisma.executorT3Relay.delete({ where: key })
  }
})

databaseTest('caller-owned control transaction retains the actual machine signature and epoch fences', async t => {
  const f = await t3BrokerFixture(t)
  const payload = { executorId: f.executorId, connectionEpoch: '1', observedAt: f.now.toISOString(),
    operation: 't3.operations.exchange' }
  const control = { ...payload, payload, signature: f.signPayload('t3_operations', payload).signature,
    type: 't3_operations' as const }
  let calls = 0
  const invoke = (input = control) => f.prisma.$transaction(tx =>
    authorizeExecutorDaemonControlCallInTransaction(tx, input, async () => { calls++; return 'authenticated' }, f.now))
  await assert.rejects(invoke({ ...control, signature: 'forged' }), { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  assert.equal(calls, 0)
  await assert.rejects(invoke({ ...control, connectionEpoch: '2' }), { code: 'EXECUTOR_CONNECTION_FENCED' })
  assert.equal(calls, 0)
  assert.equal(await invoke(), 'authenticated')
  assert.equal(calls, 1)
})

databaseTest('idle runtime lease invalidates on signed registry replacement and refuses expired readiness', async t => {
  const f = await t3BrokerFixture(t)
  await f.prisma.executorT3SessionSource.updateMany({ where: { executorId: f.executorId },
    data: { legacyHydratedGeneration: 'generation:1' } })
  const header = { ...f.source, captureGeneration: 'generation:1', selectionKey: 'fixture:all',
    sourceHighWater: '10', snapshotDigest: 'synthetic-digest', totalPages: 1, totalEntries: 1,
    scope: 'source' as const, publicationGrantRef: 'fixture:storage-only', provenance: 'prospective_unattested' as const }
  await f.prisma.$transaction(async tx => {
    await writeT3CatalogPageInTransaction(tx, header, { pageOrdinal: 0, firstEntry: 0,
      entries: [{ threadId: f.threadId, groupPath: [f.environmentId], groupOrdinal: 0, rowOrdinal: 0,
        sourceState: 'archived' }] })
    await completeT3CatalogPublicationInTransaction(tx, header)
  })
  const key = { executorId_environmentId: { executorId: f.executorId, environmentId: f.environmentId } }
  // Metadata fixture only; this lease never grants operation/native authority.
  await f.prisma.executorT3Runtime.create({ data: { ...f.source, captureGeneration: 'generation:1',
    connectionEpoch: 1n, runtimeGeneration: 'held:one', sourceRevision: T3_SOURCE_COMMIT,
    state: 'ready', expiresAt: new Date(Date.now() + 60_000) } })
  const parent = new AbortController()
  const target = { executorId: f.executorId, environmentId: f.environmentId, connectionEpoch: '1' }
  const lease = await createT3RuntimeLease(f.prisma, target, parent.signal)
  t.after(() => { lease.close(); parent.abort() })
  const lost = once(lease.invalidated, 'abort', { signal: AbortSignal.timeout(12_000) })
  await f.prisma.executorT3Runtime.update({ where: key, data: { runtimeGeneration: 'held:two' } })
  await lost // No operation or current() call drives this check.
  assert.equal(lease.invalidated.aborted, true)
  await assert.rejects(lease.current(parent.signal))
  await f.prisma.executorT3Runtime.update({ where: key, data: { expiresAt: new Date(0) } })
  await assert.rejects(createT3RuntimeLease(f.prisma, target, parent.signal), { code: 'T3_RUNTIME_UNAVAILABLE' })
})

databaseTest('machine-only exchange cannot mint an unoffered result or convert runtime readiness into source authority', async t => {
  const f = await t3BrokerFixture(t)
  const deps = { prisma: f.prisma, encryptionKeyRing: 'synthetic-encryption-key',
    authorization: createT3BrokerAuthorization({ prisma: f.prisma, humanAuthority: createUoaHumanAdmission(f.prisma),
      publicOrigin: 'https://nessie.test' }) }
  const payload = { operation: 't3.operations.exchange', frames: [], active: [], runtimes: [{
    environmentId: f.environmentId, physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1',
    runtimeGeneration: 'held-runtime:1', sourceRevision: T3_SOURCE_COMMIT, state: 'ready',
  }] }
  await assert.rejects(exchangeExecutorT3Operations(deps,
    { ...f.signed('t3_operations', payload), signature: 'forged' }, f.now), { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  const result = await exchangeExecutorT3Operations(deps, f.signed('t3_operations', { ...payload,
    frames: [{ environmentId: f.environmentId, correlationId: 'never-offered', runtimeGeneration: 'held-runtime:1',
      ordinal: 0, final: true }],
  }), f.now)
  assert.equal(result.acknowledged.length, 0)
  assert.equal(result.offers.length, 0)
  assert.equal(result.controls[0]?.state, 'cancel')
  assert.equal(await f.prisma.executorT3CommandReceipt.count({ where: { executorId: f.executorId } }), 0)
  await assert.rejects(f.prisma.$transaction(tx => resolveT3BrokerRouting(tx, {
    executorId: f.executorId, environmentId: f.environmentId, connectionEpoch: '1',
  })), { code: 'T3_CAPTURE_INCOMPLETE' })
})

databaseTest('real relay rows enforce one credit, immutable identity and terminal byte erasure; sweep retains receipts', async t => {
  const f = await t3BrokerFixture(t)
  const offered = await f.offer()
  const key = { executorId_environmentId_correlationId: { executorId: f.executorId,
    environmentId: f.environmentId, correlationId: offered.delivery.correlationId } }
  await f.prisma.executorT3Relay.create({ data: { ...key.executorId_environmentId_correlationId,
    readerId: randomUUID(), connectionEpoch: 1n, runtimeGeneration: 'held-runtime:1',
    commandId: offered.delivery.commandId, authorityReference: { fixture: 'no authority' },
    requestCiphertext: 'synthetic-ciphertext', requestDigest: `hmac-sha256:${'a'.repeat(64)}`,
    fingerprintKeyVersion: 'fixture', state: 'offered', stream: true,
    createdAt: f.now, expiresAt: new Date(f.now.getTime() + 30_000) } })
  await assert.rejects(f.prisma.executorT3Relay.update({ where: key, data: { responseOrdinal: 1 } }))
  await f.prisma.executorT3Relay.update({ where: key, data: {
    responseOrdinal: 0, responseCiphertext: 'synthetic-response', responseBytes: 18, state: 'responding',
  } })
  await assert.rejects(f.prisma.executorT3Relay.update({ where: key, data: { readerId: randomUUID() } }),
    /T3_RELAY_IDENTITY_IMMUTABLE/u)
  await assert.rejects(f.prisma.executorT3Relay.update({ where: key, data: { state: 'cancelled' } }))
  await f.prisma.executorT3Relay.update({ where: key, data: {
    acknowledgedOrdinal: 0, responseCiphertext: null, responseBytes: 0,
  } })
  await sweepT3Broker(f.prisma, new Date(f.now.getTime() + 60_000))
  assert.equal(await f.prisma.executorT3Relay.findUnique({ where: key }), null)
  assert.equal((await offered.receipt()).state, 'unknown')
  const delivery = await f.prisma.executorT3Delivery.findUniqueOrThrow({ where: key })
  assert.equal(delivery.payloadCiphertext, null)
  assert.equal(delivery.state, 'expired')
})
