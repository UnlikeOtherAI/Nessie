import assert from 'node:assert/strict'
import test from 'node:test'
import { advanceT3Capture, inspectT3SourceCurrentness, lockT3Source } from '../src/t3-session/source-index/currentness.js'
import { recordT3SourceUnavailable } from '../src/t3-session/source-index/observation.js'
import { t3BrokerFixture } from './t3-broker.fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('availability loss retains identities, aliases and tombstones without granting publication', async t => {
  const f = await t3BrokerFixture(t)
  const where = { executorId_environmentId_threadId: { executorId: f.executorId,
    environmentId: f.environmentId, threadId: f.threadId } }
  await f.prisma.executorT3NativeAlias.create({ data: { executorId: f.executorId,
    environmentId: f.environmentId, threadId: f.threadId, driver: 'codex', nativeId: 'native:one',
    continuationHomeKey: 'home:one', historyHomeKey: 'overlay:one', strength: 'strong' } })
  await f.prisma.executorT3SessionSource.update({ where, data: { sourceState: 'deleted' } })
  const request = f.signed('t3_catalog', { operation: 't3.catalog.unavailable',
    environmentId: f.environmentId, physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1' })
  assert.equal((await recordT3SourceUnavailable(f.prisma, request, f.now)).state, 'unavailable')
  assert.equal((await recordT3SourceUnavailable(f.prisma, request, f.now)).state, 'unavailable')
  assert.equal((await f.prisma.executorT3SessionSource.findUniqueOrThrow({ where })).sourceState, 'deleted')
  assert.equal(await f.prisma.executorT3NativeAlias.count({ where: { executorId: f.executorId } }), 1)
  const result = await f.prisma.$transaction(tx => inspectT3SourceCurrentness(tx, f.source))
  assert.equal(result.available, false)
  assert.equal(result.metadataComplete, false)
  assert.equal(result.catalogOrder, 'required_unbound')
  await assert.rejects(recordT3SourceUnavailable(f.prisma, f.signed('t3_catalog', {
    operation: 't3.catalog.unavailable', environmentId: f.environmentId,
    physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:old',
  }), f.now), { code: 'T3_CAPTURE_GENERATION_CONFLICT' })
  await assert.rejects(recordT3SourceUnavailable(f.prisma, { ...request, operation: 't3.catalog.complete' }, f.now),
    { code: 'T3_INVALID_OPERATION' })
})

databaseTest('capture advancement waits for hydration and invalidates the old generation on both connections', async t => {
  const f = await t3BrokerFixture(t)
  const held = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const first = f.prisma.$transaction(async tx => {
    await lockT3Source(tx, f.source)
    held.resolve()
    await release.promise
    await tx.executorT3SessionSource.update({ where: { executorId_environmentId_threadId: {
      executorId: f.executorId, environmentId: f.environmentId, threadId: f.threadId,
    } }, data: { legacyHydratedGeneration: 'generation:1' } })
  })
  await held.promise
  const second = f.prisma.$transaction(tx => advanceT3Capture(tx, { ...f.source,
    previousGeneration: 'generation:1', captureGeneration: 'generation:2' }))
  release.resolve()
  await Promise.all([first, second])
  const source = await f.prisma.executorT3SessionSource.findUniqueOrThrow({ where: {
    executorId_environmentId_threadId: {
      executorId: f.executorId, environmentId: f.environmentId, threadId: f.threadId,
    },
  } })
  assert.equal(source.legacyHydratedGeneration, null)
  assert.equal(source.sourceState, 'archived')
  assert.equal((await f.prisma.$transaction(tx => inspectT3SourceCurrentness(tx, f.source))).metadataComplete, false)
  await assert.rejects(f.prisma.$transaction(tx => advanceT3Capture(tx, { ...f.source,
    previousGeneration: 'generation:1', captureGeneration: 'generation:3' })),
  { code: 'T3_CAPTURE_GENERATION_CONFLICT' })
})

databaseTest('conflicting admitted physical roots never elect a catalogue winner', async t => {
  const f = await t3BrokerFixture(t)
  await f.prisma.executorT3SourceRoot.create({ data: { ...f.source, physicalRootKey: 'other:physical-root' } })
  await assert.rejects(f.prisma.$transaction(tx => inspectT3SourceCurrentness(tx, f.source)),
    { code: 'T3_SOURCE_CONFLICT' })
  assert.equal(await f.prisma.executorT3SessionSource.count({ where: { executorId: f.executorId } }), 1)
})
