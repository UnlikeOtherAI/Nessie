import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { decodeExecutorT3LaneOperation, encodeExecutorT3LaneOperation,
  T3_SOURCE_COMMIT, T3_FINITE_FRAGMENT_LIMITS, type T3LaneFrame } from '@nessie/schemas/t3-session'
import { storeT3FiniteFragment } from '../src/t3-session/broker/fragment-store.js'
import { encryptExecutorCommandJson, decryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { t3BrokerFixture } from './t3-broker.fixture.js'
import { t3RelayDigest } from '../src/t3-session/broker/crypto.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

// Storage/ordering fixture only: no source grant, opaque admission, successful
// human refresh or native lease is synthesized to claim an admitted result.
databaseTest('encrypted finite transfer metadata rejects replacement and order changes', async t => {
  const f = await t3BrokerFixture(t)
  const deps = { encryptionKeyRing: 'synthetic-encryption-key' }
  const request = decodeExecutorT3LaneOperation({ transportVersion: 1, protocolVersion: 2,
    sourceRevision: T3_SOURCE_COMMIT, executorId: f.executorId, environmentId: f.environmentId,
    connectionEpoch: '1', runtimeGeneration: 'held:fixture', correlationId: randomUUID(), relayOrdinal: 0,
    kind: 'request', method: 'orchestration.getThreadTitles', input: { threadIds: [f.threadId] } })
  const encoded = encodeExecutorT3LaneOperation(request)
  const digest = t3RelayDigest(deps.encryptionKeyRing, encoded)
  let row = await f.prisma.executorT3Relay.create({ data: { executorId: f.executorId,
    environmentId: f.environmentId, correlationId: request.correlationId, readerId: randomUUID(),
    connectionEpoch: 1n, runtimeGeneration: request.runtimeGeneration, stream: false, state: 'offered',
    authorityReference: { fixture: 'not-authority' }, requestDigest: digest.digest,
    fingerprintKeyVersion: digest.version, expiresAt: new Date(Date.now() + 30_000),
    requestCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { request: encoded, catalogLeases: [] }) } })
  const key = { executorId_environmentId_correlationId: { executorId: row.executorId,
    environmentId: row.environmentId, correlationId: row.correlationId } }
  const bytes = Buffer.alloc(T3_FINITE_FRAGMENT_LIMITS.bytes + 3, 65)
  const frame: T3LaneFrame = { environmentId: row.environmentId, correlationId: row.correlationId,
    runtimeGeneration: row.runtimeGeneration, ordinal: 0, final: false,
    fragment: { version: 1, encoding: 'base64', digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
      totalBytes: bytes.length, count: 2, index: 0,
      data: bytes.subarray(0, T3_FINITE_FRAGMENT_LIMITS.bytes).toString('base64') } }
  await assert.rejects(f.prisma.$transaction(tx => storeT3FiniteFragment(tx, deps, row, request,
    { ...frame, ordinal: 1 })), { code: 'T3_FRAGMENT_GEOMETRY' })
  const unchanged = () => f.prisma.executorT3Relay.findUniqueOrThrow({ where: key })
  assert.equal((await unchanged()).requestCiphertext, row.requestCiphertext)
  await f.prisma.$transaction(async tx => {
    const response = await storeT3FiniteFragment(tx, deps, row, request, frame)
    await tx.executorT3Relay.update({ where: key, data: { responseOrdinal: 0, acknowledgedOrdinal: 0,
      responseCiphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, response),
      responseBytes: Buffer.byteLength(JSON.stringify(response)), state: 'responding' } })
  })
  row = await f.prisma.executorT3Relay.findUniqueOrThrow({ where: key })
  const spool = decryptExecutorCommandJson(deps.encryptionKeyRing, row.requestCiphertext!)
  assert.deepEqual(spool.request, encoded)
  assert.deepEqual(spool.finiteTransfer, { version: 1, digest: frame.fragment!.digest,
    totalBytes: bytes.length, count: 2, nextIndex: 1 })
  const next: T3LaneFrame = { ...frame, ordinal: 1, final: true,
    fragment: { ...frame.fragment!, index: 1,
      data: bytes.subarray(T3_FINITE_FRAGMENT_LIMITS.bytes).toString('base64') } }
  for (const invalid of [{ ...next, fragment: { ...next.fragment!, digest: 'sha256:' + 'f'.repeat(64) } }, frame]) {
    await assert.rejects(f.prisma.$transaction(tx => storeT3FiniteFragment(tx, deps, row, request, invalid)))
    assert.equal((await unchanged()).requestCiphertext, row.requestCiphertext)
  }
  for (const invalid of [{ ...row, stream: true }, { ...row, commandId: 'forbidden-command' }]) {
    await assert.rejects(f.prisma.$transaction(tx => storeT3FiniteFragment(tx, deps, invalid, request, next)),
      { code: 'T3_FRAGMENT_OPERATION_UNBOUND' })
  }
})
