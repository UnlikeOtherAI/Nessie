import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { T3_SOURCE_COMMIT } from '@nessie/schemas/t3-session'
import { t3BrokerFixture } from './t3-broker.fixture.js'
import { createT3BrokerAuthorization } from '../src/t3-session/broker/authority.js'
import { exchangeExecutorT3Operations } from '../src/t3-session/broker/exchange.js'
import { sweepT3Broker } from '../src/t3-session/broker/sweep.js'
import { resolveT3BrokerRouting } from '../src/t3-session/broker/routing.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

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
