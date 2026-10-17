import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CommsCustomerImportBatchSchema } from '@nessie/schemas'
import { createCustomerImport, previewCustomerImport, mapCustomerImport, validateCustomerImport,
  confirmCustomerImport, cancelCustomerImport } from '../src/services/comms/customer-import/preparation.js'
import { executeCustomerImportPage } from '../src/services/comms/customer-import/execution.js'
import { readCustomerImport } from '../src/services/comms/customer-import/view.js'
import { sweepExpiredCustomerImports } from '../src/services/comms/customer-import/cleanup.js'
import { exportCustomerImportIssues } from '../src/services/comms/customer-import/export.js'
import { openImportStaging } from '../src/services/comms/customer-import/staging.js'
import { dbFixture, errorCode, gate } from './comms-customer-import-db-fixture.js'
import { actor as makeActor, mappings } from './comms-customer-import-values.js'
import { importMappingHash as importHashBefore } from '../src/services/comms/customer-import/conversion.js'
import type { PrismaClient } from '@prisma/client'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('person-bound encrypted staging validates every row without CRM mutations and reconciles paged final receipts', async (t) => {
  const f = await dbFixture(t)
  const csv = 'Name,Email\nAlice,alice@example.test\nSame,ALICE@example.test\nMissing,invalid\n,none@example.test\nExisting,existing@example.test\nLast,last@example.test'
  let batch = await createCustomerImport(f.deps, f.actor, f.upload(csv))
  assert.equal(batch.state, 'source'); assert.equal(batch.selection, null); assert.deepEqual(batch.sample, [])
  const stored = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.doesNotMatch(stored.stagingCiphertext!, /alice@example.test|Alice/)
  batch = await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  assert.equal(batch.suggestion.state, 'manual_required')
  batch = await mapCustomerImport(f.deps, f.actor, batch.id, mappings)
  batch = await validateCustomerImport(f.deps, f.actor, batch.id)
  assert.deepEqual(batch.validation?.counts, { total: 6, imported: 0, skipped: 1, invalid: 2, failed: 0, uncertain: 0, pending: 3 })
  assert.equal(f.writes.length, 0); assert.equal(f.definitions.length, 0)
  const first = await readCustomerImport(f.deps, f.actor, batch.id, 0, 2)
  assert.deepEqual(first.validation?.rows.map((row) => row.ordinal), [2, 3]); assert.equal(first.validation?.nextRowCursor, 3)
  assert.deepEqual(first.rows, [])
  f.provider.findByIdentity = async (identity) => identity.email === 'existing@example.test' ? [f.summary('old-record')] : []
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'ready'); assert.equal(f.writes.length, 0)
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.state, 'importing'); assert.equal(batch.counts.pending, 1)
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.state, 'completed'); assert.deepEqual(batch.counts, { total: 6, imported: 2, skipped: 2, invalid: 2, failed: 0, uncertain: 0, pending: 0 })
  assert.equal(f.writes.length, 2)
  const completed = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.equal(completed.stagingCiphertext, null)
  const receipts = await f.prisma.commsCustomerImportRow.findMany({ where: { batchId: batch.id } })
  assert.ok(receipts.every((receipt) => !('values' in receipt) && !('displayName' in receipt)))
  const page = await readCustomerImport(f.deps, f.actor, batch.id, 3, 2)
  assert.deepEqual(page.rows.map((row) => row.ordinal), [4, 5]); assert.equal(page.nextRowCursor, 5)
  const issues = await exportCustomerImportIssues(f.deps, f.actor, batch.id)
  assert.match(issues, /INVALID_EMAIL/); assert.doesNotMatch(issues, /alice@example.test|Alice/)
})

dbTest('live UOA admission, organization and owner scope are rechecked; changed authority blocks continuation', async (t) => {
  const f = await dbFixture(t)
  const batch = await f.prepare()
  await assert.rejects(readCustomerImport(f.deps, makeActor(f.org.id), batch.id), errorCode('IMPORT_NOT_FOUND'))
  await assert.rejects(readCustomerImport(f.deps, makeActor(), batch.id), errorCode('IMPORT_NOT_FOUND'))
  f.person.authority.teamRoles = {}
  Object.assign(f.actor, await f.standing.readActor(f.person.id))
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_NOT_FOUND'))
  f.person.authority.teamRoles = { [f.team.externalTeamId!]: 'member' }
  Object.assign(f.actor, await f.standing.readActor(f.person.id))
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { emailAttribute: 'other' } })
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_AUTHORITY_CHANGED'))
  assert.equal(f.writes.length, 0)
})

dbTest('source and mapping edits are refused after execution starts and stale hashes never write', async (t) => {
  const f = await dbFixture(t)
  const csv = 'Name,Email\n' + Array.from({ length: 6 }, (_, i) => `Name${i},u${i}@example.test`).join('\n')
  let batch = await f.prepare(csv)
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, 'a'.repeat(64)), errorCode('IMPORT_MAPPING_CHANGED'))
  assert.equal(f.writes.length, 0)
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  await assert.rejects(mapCustomerImport(f.deps, f.actor, batch.id, mappings), errorCode('IMPORT_IMMUTABLE'))
  await assert.rejects(previewCustomerImport(f.deps, f.actor, batch.id, { sheet: 'Sheet1', headerRow: 1 }), errorCode('IMPORT_IMMUTABLE'))
  f.live.schemaHash = 'changed-schema'
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('SCHEMA_CHANGED'))
  assert.equal(f.writes.length, 5)
})

dbTest('progress during identity checking projects pending and concurrent execute claims cannot duplicate writes', async (t) => {
  const f = await dbFixture(t), entered = gate(), release = gate()
  const batch = await f.prepare()
  f.provider.findByIdentity = async () => { entered.resolve(); await release.promise; return [] }
  const execution = executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  await entered.promise
  const progress = await readCustomerImport(f.deps, f.actor, batch.id)
  assert.ok(CommsCustomerImportBatchSchema.safeParse(progress).success)
  assert.equal(progress.rows[0]?.outcome, 'pending'); assert.equal(progress.rows[0]?.retryEligible, false)
  assert.equal(f.writes.length, 0)
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_BUSY'))
  release.resolve()
  assert.equal((await execution).counts.imported, 1); assert.equal(f.writes.length, 1)
})

dbTest('a checking crash safely resumes but a started crash remains uncertain without automatic retry', async (t) => {
  const f = await dbFixture(t)
  const batch = await f.prepare('Name,Email\nOne,one@example.test\nTwo,two@example.test')
  const staleAt = new Date(Date.now() - 60000)
  await f.prisma.commsCustomerImportRow.createMany({ data: [
    { batchId: batch.id, ordinal: 2, outcome: 'checking', idempotencyKey: 'checking-key' },
    { batchId: batch.id, ordinal: 3, outcome: 'started', idempotencyKey: 'started-key', startedAt: staleAt },
  ] })
  await f.prisma.commsCustomerImportBatch.update({ where: { id: batch.id }, data: { state: 'importing', startedAt: staleAt,
    leaseUntil: staleAt, leaseToken: randomUUID() } })
  const progress = await readCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(progress.rows[0]?.outcome, 'pending'); assert.equal(progress.rows[1]?.outcome, 'uncertain')
  const finished = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(finished.state, 'blocked'); assert.equal(finished.counts.imported, 1); assert.equal(finished.counts.uncertain, 1)
  assert.equal(f.writes.length, 1)
  await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(f.writes.length, 1)
})

dbTest('new properties are explicitly prepared before any row writes; definite input/policy refusal has named state', async (t) => {
  const f = await dbFixture(t)
  let batch = await createCustomerImport(f.deps, f.actor, f.upload('Name,Email,Category\nAlice,alice@example.test,New'))
  await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  const custom = [...mappings, { column: 2, destination: { kind: 'new' as const, key: 'category', label: 'Category' } }]
  batch = await mapCustomerImport(f.deps, f.actor, batch.id, custom)
  await validateCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(f.definitions.length, 0)
  f.provider.import!.defineTextProperty = async () => ({ state: 'input_required', code: 'CRM_INPUT_REQUIRED' })
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'input_required'); assert.equal(f.writes.length, 0)
  f.provider.import!.defineTextProperty = async () => ({ state: 'denied', code: 'CRM_PROPERTY_DENIED' })
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'denied'); assert.equal(f.writes.length, 0)
  f.provider.import!.defineTextProperty = async ({ key, label }) => {
    assert.equal(f.writes.length, 0)
    f.live.properties.push({ ...f.live.properties[0]!, key, label, isName: false, required: false }); f.live.schemaHash = 'custom-schema'
    return { state: 'done' }
  }
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'ready'); assert.notEqual(batch.mappingHash, importHashBefore(custom))
  assert.ok(batch.mappings.every((mapping) => mapping.destination.kind !== 'new'))
  batch = await executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!)
  assert.equal(batch.counts.imported, 1); assert.equal(f.writes[0]?.values.category, 'New')
})

dbTest('schema mutation during property preparation refuses ready and uncertain property writes are not repeated', async (t) => {
  const f = await dbFixture(t)
  let batch = await createCustomerImport(f.deps, f.actor, f.upload('Name,Email,Custom\nAlice,alice@example.test,x'))
  await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  batch = await mapCustomerImport(f.deps, f.actor, batch.id, [...mappings,
    { column: 2, destination: { kind: 'new', key: 'custom', label: 'Custom' } }])
  let calls = 0
  f.provider.import!.defineTextProperty = async () => { calls++; throw new Error('lost response') }
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.notice?.code, 'PROPERTY_WRITE_UNCERTAIN')
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_NOT_READY'))
  await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(calls, 1); assert.equal(f.writes.length, 0)
  const customMapping = batch.mappings
  await previewCustomerImport(f.deps, f.actor, batch.id, batch.selection!)
  await mapCustomerImport(f.deps, f.actor, batch.id, customMapping)
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.notice?.code, 'PROPERTY_WRITE_UNCERTAIN'); assert.equal(calls, 1)
  // An administrator resolves the uncertain definition; a separate existing
  // property's changed semantics still prevent confirming this old mapping.
  f.live.properties.push({ ...f.live.properties[0]!, key: 'custom', label: 'Custom', isName: false, required: false })
  f.live.properties[0]!.fingerprint = 'a'.repeat(64)
  await assert.rejects(confirmCustomerImport(f.deps, f.actor, batch.id), errorCode('SCHEMA_CHANGED'))
  const stored = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.notEqual(stored.state, 'ready')
})

dbTest('definite pre-write metadata refusal clears property intent and permits a later explicit confirm', async (t) => {
  const f = await dbFixture(t)
  let batch = await createCustomerImport(f.deps, f.actor, f.upload('Name,Email,Custom\nAlice,alice@example.test,x'))
  await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  batch = await mapCustomerImport(f.deps, f.actor, batch.id, [...mappings,
    { column: 2, destination: { kind: 'new', key: 'custom', label: 'Custom' } }])
  const actual = f.provider.import!.defineTextProperty
  f.provider.import!.defineTextProperty = async () => ({ state: 'blocked', code: 'CRM_PROPERTY_UNAVAILABLE' })
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'blocked')
  const stored = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.deepEqual(openImportStaging(f.deps.encryption, stored).propertyAttempts, [])
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, batch.id, batch.mappingHash!), errorCode('IMPORT_NOT_READY'))
  f.provider.import!.defineTextProperty = actual
  batch = await confirmCustomerImport(f.deps, f.actor, batch.id)
  assert.equal(batch.state, 'ready'); assert.equal(f.writes.length, 0)
})

dbTest('a schema change caused during property creation is caught before a second property or any row write', async (t) => {
  const f = await dbFixture(t)
  let batch = await createCustomerImport(f.deps, f.actor, f.upload('Name,Email,One,Two\nAlice,alice@example.test,x,y'))
  await previewCustomerImport(f.deps, f.actor, batch.id, { sheet: batch.sheets[0]!.name, headerRow: 1 })
  batch = await mapCustomerImport(f.deps, f.actor, batch.id, [...mappings,
    { column: 2, destination: { kind: 'new', key: 'custom_one', label: 'One' } },
    { column: 3, destination: { kind: 'new', key: 'custom_two', label: 'Two' } }])
  let calls = 0
  f.provider.import!.defineTextProperty = async ({ key, label }) => {
    calls++; f.live.properties.push({ ...f.live.properties[0]!, key, label, isName: false, required: false })
    f.live.properties[0]!.fingerprint = 'b'.repeat(64)
    return { state: 'done' }
  }
  await assert.rejects(confirmCustomerImport(f.deps, f.actor, batch.id), errorCode('SCHEMA_CHANGED'))
  assert.equal(calls, 1); assert.equal(f.writes.length, 0)
  const stored = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: batch.id } })
  assert.equal(stored.state, 'mapping')
})

dbTest('cancel and expiry sweep erase only disposable staging and retain owner-bound receipts', async (t) => {
  const f = await dbFixture(t)
  const cancelled = await f.prepare()
  await cancelCustomerImport(f.deps, f.actor, cancelled.id)
  assert.equal((await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: cancelled.id } })).stagingCiphertext, null)
  const expired = await f.prepare()
  const future = new Date()
  await f.prisma.commsCustomerImportBatch.update({ where: { id: expired.id }, data: { expiresAt: new Date(future.getTime() - 1000) } })
  f.setNow(future)
  await assert.rejects(executeCustomerImportPage(f.deps, f.actor, expired.id, expired.mappingHash!), errorCode('IMPORT_EXPIRED'))
  // The production sweep is global; delegate to real Postgres with this
  // fixture's tenant restriction so concurrent suites cannot be mutated.
  const scoped = { commsCustomerImportBatch: { updateMany: (input) => f.prisma.commsCustomerImportBatch.updateMany({
    ...input, where: { ...input.where, organizationId: f.org.id },
  }) } } as unknown as PrismaClient
  await sweepExpiredCustomerImports(scoped, future)
  const stored = await f.prisma.commsCustomerImportBatch.findUniqueOrThrow({ where: { id: expired.id } })
  assert.equal(stored.stagingCiphertext, null); assert.equal(stored.state, 'expired')
  assert.equal(f.writes.length, 0)
  assert.throws(() => openImportStaging(f.deps.encryption, stored), errorCode('IMPORT_STAGING_GONE'))
})
