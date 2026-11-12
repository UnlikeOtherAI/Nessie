import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { QuotaExceededError, reconcilePublicObjectAccounting } from '../src/files/index.js'
import { barrier, publicObjectFixture } from './public-object-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('intent and quota reservation commit before PUT; failed intent writes expose no bytes', async (t) => {
  const f = await publicObjectFixture(t)
  let writes = 0
  f.hooks.put = async (key) => {
    writes++
    const row = await f.prisma.publicObjectPublication.findUniqueOrThrow({ where: { publicKey: key } })
    assert.equal(row.sourceKey, f.attachment.storageKey)
    assert.equal(row.sha256, createHash('sha256').update(f.bytes).digest('hex'))
    assert.equal(row.state, 'preparing')
    assert.equal(await f.usage(), BigInt(f.bytes.length))
  }
  for (const model of ['PublicObjectPublication', 'StorageUsageEvent']) {
    f.hooks.db = (name, operation) => { if (name === model && operation === 'create') throw new Error('DB failed') }
    await assert.rejects(f.publish(), /DB failed/)
    assert.equal(writes, 0)
    assert.equal(await f.usage(), 0n)
    assert.equal(await f.prisma.publicObjectPublication.count({ where: { organizationId: f.organizationId } }), 0)
  }
  f.hooks.db = () => {}
  assert.ok(await f.publish())
  assert.equal(writes, 1)
})

dbTest('DB outage after successful PUT leaves durable recovery; restart deletes and settles once', async (t) => {
  const f = await publicObjectFixture(t)
  let key = ''
  f.hooks.afterPut = async (written) => {
    key = written
    f.hooks.db = () => { throw new Error('DB offline') }
  }
  await assert.rejects(f.publish(), /DB offline/)
  assert.deepEqual(await f.disk.get(key), f.bytes)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
  f.hooks.db = () => {}
  await f.sweep()
  await f.sweep()
  assert.equal(await f.disk.get(key), null)
  assert.equal(await f.usage(), 0n)
  assert.equal(await f.prisma.storageUsageEvent.count({ where: {
    organizationId: f.organizationId, operation: 'delete.public',
  } }), 1)
})

dbTest('failed signature transaction is rolled back; ready orphan is reclaimed after restart', async (t) => {
  const f = await publicObjectFixture(t)
  const copy = (await f.publish())!
  f.hooks.db = (model, operation) => {
    if (model === 'EmailSignatureImage' && operation === 'create') throw new Error('publication insert failed')
  }
  await assert.rejects(f.save(copy.publicKey), /publication insert failed/)
  f.hooks.db = () => {}
  await assert.rejects(f.save(copy.publicKey, true), /publication row rollback/)
  assert.equal(await f.prisma.emailSignatureImage.count({ where: { organizationId: f.organizationId } }), 0)
  await f.sweep()
  assert.equal(await f.disk.get(copy.publicKey), null)
  assert.equal(await f.usage(), 0n)
})

dbTest('DB failure after DELETE retains the reservation until an idempotent restart settlement', async (t) => {
  const f = await publicObjectFixture(t)
  const copy = (await f.publish())!
  f.hooks.delete = async () => {
    f.hooks.db = (model, operation) => {
      if (model === 'StorageUsageEvent' && operation === 'create') throw new Error('settlement offline')
    }
  }
  await assert.rejects(f.files.unpublishPublicObject(copy.publicKey, f.organizationId, f.attribution), /settlement offline/)
  assert.equal(await f.disk.get(copy.publicKey), null)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
  f.hooks.db = () => {}
  f.hooks.delete = async () => {}
  await f.sweep()
  assert.equal(await f.usage(), 0n)
})

dbTest('storage PUT and DELETE failures recover without losing intent or charging repeated retries', async (t) => {
  const f = await publicObjectFixture(t)
  f.hooks.afterPut = async () => { throw new Error('PUT result lost') }
  f.hooks.delete = async () => { throw new Error('DELETE unavailable') }
  await assert.rejects(f.publish(), /PUT result lost/)
  const row = await f.prisma.publicObjectPublication.findFirstOrThrow({ where: { organizationId: f.organizationId } })
  assert.equal(row.state, 'retired')
  await f.sweep()
  assert.deepEqual(await f.disk.get(row.publicKey), f.bytes)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
  f.hooks.delete = async () => {}
  await f.sweep()
  await f.sweep()
  assert.equal(await f.disk.get(row.publicKey), null)
  assert.equal(await f.usage(), 0n)
})

dbTest('quota refuses before anonymous PUT and active reuse needs no second reservation', async (t) => {
  const f = await publicObjectFixture(t)
  const total = (await f.files.currentUsage({ organizationId: f.organizationId })).usedBytes
  const budget = await f.prisma.budget.create({ data: { organizationId: f.organizationId,
    scopeType: 'organization', scopeId: f.organizationId, period: 'monthly', storageLimitBytes: total } })
  let writes = 0
  f.hooks.put = async () => { writes++ }
  for (let i = 0; i < 3; i++) await assert.rejects(f.publish(), QuotaExceededError)
  assert.equal(writes, 0)
  assert.equal(await f.usage(), 0n)
  await f.prisma.budget.update({ where: { id: budget.id }, data: { storageLimitBytes: total + BigInt(f.bytes.length) } })
  const first = (await f.publish())!
  await f.save(first.publicKey)
  const second = (await f.publish())!
  assert.equal(second.publicKey, first.publicKey)
  assert.equal(writes, 1)
  await f.files.unpublishPublicObject(first.publicKey, f.organizationId, f.attribution)
  assert.deepEqual(await f.disk.get(first.publicKey), f.bytes)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
})

dbTest('late PUT after expiry and recovery cannot overwrite a republished generation', async (t) => {
  const f = await publicObjectFixture(t)
  const entered = barrier(), resume = barrier()
  let oldKey = ''
  f.hooks.put = async (key) => { oldKey = key; entered.release(); await resume.wait }
  const old = assert.rejects(f.publish(), /expired/)
  await entered.wait
  t.after(() => resume.release())
  await f.sweep()
  f.hooks.put = async () => {}
  const current = (await f.publish())!
  await f.save(current.publicKey)
  assert.notEqual(current.publicKey, oldKey)
  // The stale writer resumes after its tombstone was already swept. Simulate
  // death/outage before its catch can clean up: the next process must do it.
  f.hooks.afterPut = async (key) => {
    if (key === oldKey) f.hooks.delete = async () => { throw new Error('cleanup offline') }
  }
  resume.release()
  await old
  assert.deepEqual(await f.disk.get(oldKey), f.bytes)
  f.hooks.delete = async () => {}
  await f.sweep()
  assert.equal(await f.disk.get(oldKey), null)
  assert.deepEqual(await f.disk.get(current.publicKey), f.bytes)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
})

dbTest('late DELETE after remove and republish cannot delete the new active bytes or restore a retired reference', async (t) => {
  const f = await publicObjectFixture(t)
  const first = (await f.publish())!
  await f.save(first.publicKey)
  await f.save(null)
  const entered = barrier(), resume = barrier()
  f.hooks.delete = async (key) => { if (key === first.publicKey) { entered.release(); await resume.wait } }
  const deletion = f.files.unpublishPublicObject(first.publicKey, f.organizationId, f.attribution)
  await entered.wait
  t.after(() => resume.release())
  await f.save(first.publicKey)
  assert.equal((await f.prisma.emailSignatureImage.findFirstOrThrow({ where: {
    organizationId: f.organizationId,
  } })).publicKey, null, 'stale save retains the working API mirror')
  const current = (await f.publish())!
  await f.save(current.publicKey)
  resume.release()
  await deletion
  assert.equal(await f.disk.get(first.publicKey), null)
  assert.deepEqual(await f.disk.get(current.publicKey), f.bytes)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
})

dbTest('legacy keys keep saved references, reconcile missing usage and retire without reuse', async (t) => {
  const f = await publicObjectFixture(t)
  // Model the migration's adoption of a live legacy row, including the old
  // write-before-accounting failure. No provider listing is assumed.
  await f.disk.put(f.logicalKey, f.bytes, 'image/gif')
  await f.prisma.emailSignatureImage.create({ data: {
    organizationId: f.organizationId, attachmentId: f.attachment.id, publicKey: f.logicalKey,
  } })
  await f.prisma.publicObjectPublication.create({ data: { organizationId: f.organizationId,
    attachmentId: f.attachment.id, logicalKey: f.logicalKey, publicKey: f.logicalKey,
    sizeBytes: BigInt(f.bytes.length), state: 'active', legacy: true, accountingPending: true,
    actorId: 'adoption', expiresAt: new Date(0) } })
  await reconcilePublicObjectAccounting(f.prisma)
  await reconcilePublicObjectAccounting(f.prisma)
  await f.sweep()
  assert.deepEqual(await f.disk.get(f.logicalKey), f.bytes)
  assert.equal(await f.usage(), BigInt(f.bytes.length))
  let writes = 0
  f.hooks.put = async () => { writes++ }
  const reused = (await f.publish())!
  assert.equal(reused.publicKey, f.logicalKey)
  assert.equal(writes, 0, 'adoption never overwrites a stable key or reserves another copy')
  assert.equal(await f.usage(), BigInt(f.bytes.length))
  await f.save(f.logicalKey)
  await f.save(null)
  await f.sweep()
  await f.save(f.logicalKey)
  assert.equal((await f.prisma.emailSignatureImage.findFirstOrThrow({ where: {
    organizationId: f.organizationId,
  } })).publicKey, null)
  assert.equal(await f.disk.get(f.logicalKey), null)
  assert.equal(await f.usage(), 0n)
  const current = (await f.publish())!
  assert.notEqual(current.publicKey, f.logicalKey)
})

dbTest('unknown legacy bytes are not cleanup authority without a durable intent', async (t) => {
  const f = await publicObjectFixture(t)
  await f.disk.put(f.logicalKey, f.bytes, 'image/gif')
  await f.files.unpublishPublicObject(f.logicalKey, f.organizationId, f.attribution)
  await f.sweep()
  assert.deepEqual(await f.disk.get(f.logicalKey), f.bytes)
  assert.equal(await f.usage(), 0n, 'provider inventory is required for unrecorded legacy bytes')
})
