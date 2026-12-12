import assert from 'node:assert/strict'
import test from 'node:test'
import { T3_SOURCE_COMMIT, type T3InspectionRuntimeAnnouncement } from '@nessie/schemas/t3-session'
import { lockExecutorConnection } from '../src/executor-daemon-proof.js'
import { recordT3InspectionRuntimeAnnouncements, resolveT3InspectionRouting }
  from '../src/t3-session/broker/inspection-routing.js'
import { resolveT3BrokerRouting } from '../src/t3-session/broker/routing.js'
import { t3BrokerFixture } from './t3-broker.fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

// Registry/currentness fixtures only. They assert no human, native, command or
// result authority and never call an original engine/effect implementation.
databaseTest('cold inspection routes independently and never publishes retained readiness', async t => {
  const f = await t3BrokerFixture(t)
  const descriptor: T3InspectionRuntimeAnnouncement = { role: 'source-inspection',
    environmentId: f.environmentId, runtimeGeneration: 'cold:writer', sourceRevision: T3_SOURCE_COMMIT,
    physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1' }
  const target = { executorId: f.executorId, environmentId: f.environmentId, connectionEpoch: '1' }
  await f.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, f.executorId)
    await recordT3InspectionRuntimeAnnouncements(tx, f.executorId, '1', [descriptor], new Date())
    assert.equal((await resolveT3InspectionRouting(tx, target)).runtimeGeneration, 'cold:writer')
    assert.equal(await tx.executorT3Runtime.count({ where: { executorId: f.executorId } }), 0)
    await assert.rejects(resolveT3BrokerRouting(tx, target), { code: 'T3_RUNTIME_UNAVAILABLE' })
  })
  // A distinct retained graph row does not replace cold inspection availability.
  await f.prisma.executorT3Runtime.create({ data: { ...f.source,
    runtimeGeneration: 'retained:graph', sourceRevision: T3_SOURCE_COMMIT, connectionEpoch: 1n,
    captureGeneration: 'generation:1', state: 'ready', expiresAt: new Date(Date.now() + 60000) } })
  await f.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, f.executorId)
    assert.equal((await resolveT3InspectionRouting(tx, target)).runtimeGeneration, 'cold:writer')
    // Fixture capture is deliberately incomplete. Inspection cannot upgrade it.
    await assert.rejects(resolveT3BrokerRouting(tx, target), { code: 'T3_CAPTURE_INCOMPLETE' })
    await recordT3InspectionRuntimeAnnouncements(tx, f.executorId, '1', [], new Date())
    await assert.rejects(resolveT3InspectionRouting(tx, target), { code: 'T3_INSPECTION_RUNTIME_UNAVAILABLE' })
    const retained = await tx.executorT3Runtime.findUniqueOrThrow({
      where: { executorId_environmentId: { executorId: f.executorId, environmentId: f.environmentId } } })
    assert.equal(retained.runtimeGeneration, 'retained:graph')
    assert.equal(retained.state, 'ready')
  })
})

databaseTest('inspection routing refuses stale epoch, changed capture and source withdrawal', async t => {
  const f = await t3BrokerFixture(t)
  const descriptor: T3InspectionRuntimeAnnouncement = { role: 'source-inspection',
    environmentId: f.environmentId, runtimeGeneration: 'cold:writer', sourceRevision: T3_SOURCE_COMMIT,
    physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1' }
  const target = { executorId: f.executorId, environmentId: f.environmentId, connectionEpoch: '1' }
  await f.prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, f.executorId)
    await recordT3InspectionRuntimeAnnouncements(tx, f.executorId, '1', [descriptor], new Date())
    await assert.rejects(resolveT3InspectionRouting(tx, { ...target, connectionEpoch: '2' }),
      { code: 'T3_INSPECTION_RUNTIME_UNAVAILABLE' })
    await tx.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
      executorId: f.executorId, physicalRootKey: f.source.physicalRootKey } },
    data: { captureGeneration: 'generation:2' } })
    await assert.rejects(resolveT3InspectionRouting(tx, target), { code: 'T3_SOURCE_NOT_ADMITTED' })
    await assert.rejects(recordT3InspectionRuntimeAnnouncements(tx, f.executorId, '1', [descriptor], new Date()),
      { code: 'T3_CAPTURE_GENERATION_CONFLICT' })
    await recordT3InspectionRuntimeAnnouncements(tx, f.executorId, '1', [
      { ...descriptor, captureGeneration: 'generation:2' },
    ], new Date())
    await tx.executorT3SourceRoot.update({ where: { executorId_physicalRootKey: {
      executorId: f.executorId, physicalRootKey: f.source.physicalRootKey } }, data: { availability: 'unavailable' } })
    await assert.rejects(resolveT3InspectionRouting(tx, target), { code: 'T3_SOURCE_NOT_ADMITTED' })
  })
})
