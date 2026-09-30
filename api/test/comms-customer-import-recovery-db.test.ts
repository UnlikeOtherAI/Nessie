import assert from 'node:assert/strict'
import test from 'node:test'
import { executeCustomerImportPage } from '../src/services/comms/customer-import/execution.js'
import { readCustomerImport } from '../src/services/comms/customer-import/view.js'
import { CustomerImportWriteError } from '../src/services/comms/customer-import/write-errors.js'
import { dbFixture, errorCode } from './comms-customer-import-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('uncertain DeepCRM writes require a deliberate identical-key/arguments replay inside 24 hours', async (t) => {
  const f = await dbFixture(t)
  let batch = await f.prepare()
  const calls: Array<{ values: Record<string, unknown>; idempotencyKey: string }> = []
  const persisted = new Set<string>()
  f.provider.import!.createRecord = async (input) => {
    calls.push(structuredClone(input)); persisted.add(input.idempotencyKey)
    if (calls.length === 1) throw new CustomerImportWriteError(false, 'WRITE_UNCERTAIN')
    return f.summary('already-created').key
  }
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.state, 'blocked'); assert.equal(batch.counts.uncertain, 1); assert.equal(batch.rows[0]?.retryEligible, true)
  await readCustomerImport(f.deps, f.actor, batch.id)
  await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(calls.length, 1)
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!, 2)
  assert.equal(batch.state, 'completed'); assert.equal(batch.counts.imported, 1)
  assert.deepEqual(calls[1], calls[0]); assert.equal(persisted.size, 1)
})

dbTest('HubSpot unknown writes stay uncertain and neither normal pages nor explicit replay recreate them', async (t) => {
  const f = await dbFixture(t, 'hubspot')
  let batch = await f.prepare()
  let calls = 0
  f.provider.import!.createRecord = async () => { calls++; throw new CustomerImportWriteError(false, 'WRITE_UNCERTAIN') }
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.counts.uncertain, 1); assert.equal(batch.rows[0]?.retryEligible, false)
  await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!, 2), errorCode('IMPORT_RETRY_INELIGIBLE'))
  assert.equal(calls, 1)
})

dbTest('a blocked already-started batch keeps partial receipts and permits only an explicit remaining page', async (t) => {
  const f = await dbFixture(t)
  let batch = await f.prepare('Name,Email\n' + Array.from({ length: 6 }, (_, index) =>
    `Person ${index},person${index}@example.test`).join('\n'))
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.counts.imported, 5); assert.equal(batch.counts.pending, 1)
  await f.prisma.commsCustomerImportBatch.update({ where: { id: batch.id }, data: { state: 'blocked' } })
  const progress = await readCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(progress.state, 'blocked'); assert.equal(progress.rows.length, 5); assert.equal(f.writes.length, 5)
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.state, 'completed'); assert.equal(batch.counts.imported, 6); assert.equal(f.writes.length, 6)
})

dbTest('stale DeepCRM rows and changed replay arguments are refused before a create', async (t) => {
  const f = await dbFixture(t)
  const batch = await f.prepare()
  await f.prisma.commsCustomerImportRow.create({ data: { batchId: batch.id, ordinal: 2,
    outcome: 'uncertain', startedAt: new Date(Date.now() - 25 * 3600000), idempotencyKey: 'original-key' } })
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!, 2), errorCode('IMPORT_RETRY_INELIGIBLE'))
  await f.prisma.commsCustomerImportRow.update({ where: { batchId_ordinal: { batchId: batch.id, ordinal: 2 } },
    data: { startedAt: new Date(), argumentsHash: 'different-arguments' } })
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!, 2), errorCode('IMPORT_ARGUMENTS_CHANGED'))
  assert.equal(f.writes.length, 0)
})

dbTest('receipt storage failure leaves the durable started intent and never automatically replays a successful CRM write', async (t) => {
  const f = await dbFixture(t)
  const batch = await f.prepare()
  const original = f.prisma.commsCustomerImportRow.upsert.bind(f.prisma.commsCustomerImportRow)
  f.prisma.commsCustomerImportRow.upsert = ((input) => {
    if (input.update.outcome === 'imported') return Promise.reject(new Error('simulated receipt outage'))
    return original(input)
  }) as typeof f.prisma.commsCustomerImportRow.upsert
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_RECEIPT_UNCERTAIN'))
  assert.equal(f.writes.length, 1)
  const progress = await readCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(progress.rows[0]?.outcome, 'uncertain')
  const receipt = await f.prisma.commsCustomerImportRow.findUniqueOrThrow({ where: { batchId_ordinal: { batchId: batch.id, ordinal: 2 } } })
  assert.equal(receipt.outcome, 'started'); assert.ok(receipt.argumentsHash)
  f.prisma.commsCustomerImportRow.upsert = original
  await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(f.writes.length, 1)
})

dbTest('definite refusal and identity lookup failure produce bounded outcomes without overwrite or retries', async (t) => {
  const f = await dbFixture(t)
  const batch = await f.prepare('Name,Email\nOne,one@example.test\nTwo,two@example.test')
  f.provider.findByIdentity = async ({ email }) => { if (email === 'two@example.test') throw new Error('secret upstream details'); return [] }
  f.provider.import!.createRecord = async () => { throw new CustomerImportWriteError(true, 'CRM_CREATE_REFUSED') }
  const progress = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(progress.state, 'completed'); assert.equal(progress.counts.failed, 2)
  assert.deepEqual(progress.rows.map((row) => row.code), ['CRM_CREATE_REFUSED', 'IDENTITY_LOOKUP_FAILED'])
  assert.doesNotMatch(JSON.stringify(progress.rows), /secret upstream/)
})
