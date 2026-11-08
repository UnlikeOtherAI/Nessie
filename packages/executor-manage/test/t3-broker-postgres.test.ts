import assert from 'node:assert/strict'
import test from 'node:test'
import { recordT3ExecutorReceipt } from '../src/t3-session/receipts/intake.js'
import { expireT3Deliveries } from '../src/t3-session/receipts/expiry.js'
import { t3BrokerFixture } from './t3-broker.fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('signed T3 evidence requires the exact server-offered attempt', async t => {
  const f = await t3BrokerFixture(t)
  const offered = await f.offer()
  const evidence = { state: 'admitted', sourceSequence: '12' }
  const valid = offered.body(evidence)
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, { ...valid, signature: 'forged' }, f.now),
    { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  const payload = Object.fromEntries(Object.entries(valid).filter(([field]) => field !== 'signature'))
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, f.signPayload('session_view', payload), f.now),
    { code: 'EXECUTOR_DAEMON_PROOF_INVALID' })
  for (const override of [{ runtimeGeneration: 'runtime:old' }, { relayOrdinal: '2' }]) {
    await assert.rejects(recordT3ExecutorReceipt(f.prisma, offered.body(evidence, override), f.now),
      { code: 'T3_DELIVERY_FENCED' })
  }
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, offered.body(evidence, { connectionEpoch: '2' }), f.now),
    { code: 'EXECUTOR_CONNECTION_FENCED' })
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, offered.body(evidence, { commandId: 'made-up' }), f.now),
    { code: 'T3_DELIVERY_NOT_OFFERED' })
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, offered.body(evidence, { correlationId: 'made-up' }), f.now),
    { code: 'T3_DELIVERY_NOT_OFFERED' })
  const prepared = await f.offer('prepared')
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, prepared.body(evidence), f.now),
    { code: 'T3_DELIVERY_NOT_OFFERED' })
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, offered.body({ ...evidence, value: 'forbidden' }), f.now),
    { code: 'T3_UNKNOWN_FIELD' })
  assert.equal((await offered.receipt()).state, 'prepared')
})

databaseTest('concurrent receipt retry is stable; weaker evidence never erases committed observation', async t => {
  const f = await t3BrokerFixture(t)
  const offered = await f.offer()
  const admitted = offered.body({ state: 'admitted', sourceSequence: '12' })
  const [first, second] = await Promise.all([
    recordT3ExecutorReceipt(f.prisma, admitted, f.now), recordT3ExecutorReceipt(f.prisma, admitted, f.now),
  ])
  assert.deepEqual(first, second)
  assert.equal(first.state, 'admitted')
  await assert.rejects(recordT3ExecutorReceipt(f.prisma,
    offered.body({ state: 'admitted', sourceSequence: '13' }), f.now), { code: 'T3_RECEIPT_SEQUENCE_CONFLICT' })
  const observed = await recordT3ExecutorReceipt(f.prisma, offered.body({ state: 'provider_observed',
    sourceSequence: '12', providerObservationRef: 'original-provider-turn:one' }), f.now)
  assert.equal(observed.state, 'provider_observed')
  assert.equal((await recordT3ExecutorReceipt(f.prisma, offered.body({ state: 'unknown' }), f.now)).state,
    'provider_observed')
  assert.equal((await recordT3ExecutorReceipt(f.prisma, admitted, f.now)).state, 'provider_observed')
  await assert.rejects(recordT3ExecutorReceipt(f.prisma, offered.body({ state: 'provider_observed',
    sourceSequence: '12', providerObservationRef: 'different-turn' }), f.now), { code: 'T3_PROVIDER_EVIDENCE_CONFLICT' })
  await assert.rejects(recordT3ExecutorReceipt(f.prisma,
    offered.body({ state: 'rejected', rejectionCode: 'not_admitted' }), f.now), { code: 'T3_REJECTION_CONFLICT' })
  const delivery = await f.prisma.executorT3Delivery.findUniqueOrThrow({ where: {
    executorId_environmentId_correlationId: { executorId: f.executorId,
      environmentId: f.environmentId, correlationId: offered.delivery.correlationId } } })
  assert.equal(delivery.payloadCiphertext, null)
})

databaseTest('pending vault persistence cannot become admission; uncertain delivery can reconcile', async t => {
  const f = await t3BrokerFixture(t)
  const offered = await f.offer()
  const where = { executorId_environmentId_commandId: { executorId: f.executorId,
    environmentId: f.environmentId, commandId: offered.delivery.commandId } }
  await f.prisma.executorT3CommandReceipt.update({ where, data: { vaultPersistenceState: 'pending' } })
  await assert.rejects(recordT3ExecutorReceipt(f.prisma,
    offered.body({ state: 'admitted', sourceSequence: '12' }), f.now), { code: 'T3_VAULT_PERSISTENCE_REQUIRED' })
  assert.equal((await recordT3ExecutorReceipt(f.prisma, offered.body({ state: 'unknown' }), f.now)).state, 'unknown')
  // This is a metadata-only non-secret command fixture, not a simulated vault save.
  await f.prisma.executorT3CommandReceipt.update({ where, data: { vaultPersistenceState: 'not_required' } })
  assert.equal((await recordT3ExecutorReceipt(f.prisma,
    offered.body({ state: 'admitted', sourceSequence: '12' }), f.now)).state, 'admitted')
})

databaseTest('bounded expiry erases only due attempts and retains receipt evidence', async t => {
  const f = await t3BrokerFixture(t)
  const unknown = await f.offer()
  const admitted = await f.offer()
  await recordT3ExecutorReceipt(f.prisma, admitted.body({ state: 'admitted', sourceSequence: '12' }), f.now)
  const later = new Date(f.now.getTime() + 30_001)
  assert.deepEqual(await expireT3Deliveries(f.prisma, f.executorId, 1, later), { expired: 1, mayHaveMore: true })
  assert.deepEqual(await expireT3Deliveries(f.prisma, f.executorId, 10, later), { expired: 1, mayHaveMore: false })
  assert.equal((await unknown.receipt()).state, 'unknown')
  assert.equal((await admitted.receipt()).state, 'admitted')
  const rows = await f.prisma.executorT3Delivery.findMany({ where: { executorId: f.executorId } })
  assert.ok(rows.every(row => row.state === 'expired' && row.payloadCiphertext === null))
  await assert.rejects(recordT3ExecutorReceipt(f.prisma,
    unknown.body({ state: 'admitted', sourceSequence: '14' }), later), { code: 'T3_DELIVERY_NOT_OFFERED' })
  await assert.rejects(expireT3Deliveries(f.prisma, f.executorId, 501), { code: 'T3_INVALID_EXPIRY_LIMIT' })
})
