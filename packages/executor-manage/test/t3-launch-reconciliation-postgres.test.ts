import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { t3BrokerFixture } from './t3-broker.fixture.js'
import { lockExecutorConnection } from '../src/executor-daemon-proof.js'
import { readT3LaunchAttempt, requireUnrecordedT3Launch } from '../src/t3-session/broker/launch-attempt.js'
import { expireT3Deliveries } from '../src/t3-session/receipts/expiry.js'
import { acknowledgeT3RelayFrame, cancelT3Reader, cancelT3Relay } from '../src/t3-session/broker/reader.js'
import { exchangeExecutorT3Operations, type T3BrokerDeps } from '../src/t3-session/broker/exchange.js'
import { activeT3Relay } from '../src/t3-session/broker/retire.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('launch mailbox survives acknowledgement or caller disconnect until its original expiry', async t => {
  const f = await t3BrokerFixture(t)
  const deps = { prisma: f.prisma } as T3BrokerDeps
  for (const disconnect of [false, true]) {
    const offered = await f.offer()
    const identity = { executorId: f.executorId, environmentId: f.environmentId,
      commandId: offered.delivery.commandId, correlationId: offered.delivery.correlationId }
    const relay = await f.prisma.executorT3Relay.create({ data: { ...identity, readerId: randomUUID(),
      connectionEpoch: 1n, runtimeGeneration: 'runtime:1', stream: false, final: true, state: 'responding',
      requestCiphertext: 'fixture-request', responseCiphertext: 'fixture-response', responseBytes: 16,
      responseOrdinal: 0, authorityReference: { fixture: 'not-authority' },
      requestDigest: 'hmac-sha256:' + 'a'.repeat(64), fingerprintKeyVersion: 'fixture',
      expiresAt: new Date(Date.now() + 60_000) } })
    if (disconnect) await cancelT3Relay(deps, relay, true)
    else await acknowledgeT3RelayFrame(deps, relay, 0, true)
    await acknowledgeT3RelayFrame(deps, relay, 0, true)
    await cancelT3Relay(deps, relay)
    await cancelT3Reader(deps, relay.readerId)
    assert.equal(await f.prisma.executorT3Relay.count({ where: { executorId: f.executorId, ...activeT3Relay } }), 0)
    const target = { environmentId: f.environmentId, correlationId: relay.correlationId,
      runtimeGeneration: relay.runtimeGeneration }
    const exchange = await exchangeExecutorT3Operations(deps, f.signed('t3_operations', {
      operation: 't3.operations.exchange', frames: [], runtimes: [], active: [target],
    }), f.now)
    assert.deepEqual(exchange.offers, [])
    assert.deepEqual(exchange.controls, [{ ...target, state: 'cancel', nextOrdinal: 0 }])
    const attempt = await f.prisma.$transaction(tx => readT3LaunchAttempt(tx, identity))
    assert.equal(attempt.relay?.state, 'responding')
    assert.equal(attempt.relay?.acknowledgedOrdinal, 0)
    assert.equal(attempt.relay?.requestCiphertext, null)
    assert.equal(attempt.relay?.responseCiphertext, relay.responseCiphertext)
    assert.equal(attempt.relay?.responseBytes, relay.responseBytes)
    assert.deepEqual(attempt.relay?.expiresAt, relay.expiresAt)
    assert.equal(attempt.delivery?.payloadCiphertext, null)
  }
})

// Real storage fence only. No test-supplied callback or forged admission stands
// in for positive UOA/tool/source/result authorization.
databaseTest('expired erased frames remain recorded and cannot enable another first dispatch', async t => {
  const f = await t3BrokerFixture(t)
  const offered = await f.offer()
  const identity = { executorId: f.executorId, environmentId: f.environmentId,
    commandId: offered.delivery.commandId, correlationId: offered.delivery.correlationId }
  const before = await offered.receipt()
  await f.prisma.executorT3Relay.create({ data: { ...identity, readerId: randomUUID(),
    connectionEpoch: 1n, runtimeGeneration: 'runtime:1', stream: false, final: true, state: 'complete',
    requestCiphertext: null, responseCiphertext: null, authorityReference: { fixture: 'not-authority' },
    requestDigest: 'hmac-sha256:' + 'a'.repeat(64), fingerprintKeyVersion: 'fixture',
    createdAt: new Date(Date.now() - 2000), expiresAt: new Date(Date.now() - 1000) } })
  // Model the sweep's deletion on this synthetic row only; never run a global
  // maintenance pass against other tests' pending work in the shared database.
  await f.prisma.executorT3Relay.delete({ where: { executorId_environmentId_correlationId: {
    executorId: identity.executorId, environmentId: identity.environmentId, correlationId: identity.correlationId } } })
  await expireT3Deliveries(f.prisma, f.executorId, 100, new Date(Date.now() + 60_000))
  await f.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, f.executorId)
    const state = await readT3LaunchAttempt(tx, identity)
    assert.equal(state.recorded, true)
    assert.equal(state.relay, null)
    assert.equal(state.delivery?.payloadCiphertext, null)
    assert.equal(state.delivery?.state, 'expired')
    assert.equal(state.receipt?.fingerprint, before.fingerprint)
    await assert.rejects(requireUnrecordedT3Launch(tx, identity), { code: 'T3_LAUNCH_RECONCILIATION_REQUIRED' })
    await assert.rejects(requireUnrecordedT3Launch(tx, { ...identity, correlationId: 'replacement' }),
      { code: 'T3_LAUNCH_RECONCILIATION_REQUIRED' })
  })
})

databaseTest('concurrent absent snapshots admit at most one persisted first-dispatch identity', async t => {
  const f = await t3BrokerFixture(t)
  const identity = { executorId: f.executorId, environmentId: f.environmentId,
    commandId: 'command:' + randomUUID(), correlationId: 'attempt:' + randomUUID() }
  const snapshots = await Promise.all([0, 1].map(() => f.prisma.$transaction(tx => readT3LaunchAttempt(tx, identity))))
  assert.ok(snapshots.every(row => !row.recorded))
  const claim = () => f.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, f.executorId)
    await requireUnrecordedT3Launch(tx, identity)
    // A fixture receipt exercises the existing durable fence; it proves no effect.
    await tx.executorT3CommandReceipt.create({ data: { executorId: identity.executorId,
      environmentId: identity.environmentId, commandId: identity.commandId,
      actorReference: { fixture: 'not-authority' }, fingerprint: 'hmac-sha256:' + 'a'.repeat(64),
      fingerprintKeyVersion: 'fixture' } })
  })
  const results = await Promise.allSettled([claim(), claim()])
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1)
  const failure = results.find(row => row.status === 'rejected')
  assert.ok(failure?.status === 'rejected')
  assert.equal(failure.reason.code, 'T3_LAUNCH_RECONCILIATION_REQUIRED')
})
