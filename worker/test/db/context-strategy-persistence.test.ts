import assert from 'node:assert/strict'
import { readAgentRecordForActor, updateAgentRecord } from '@nessie/team-admin'
import { cleanupScope, seedRun, seedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'unavailable-controller-fixture'
process.env['OPENAI_API_KEY'] = 'unavailable-controller-fixture'
process.env['NESSIE_MODEL_BASE_URL'] = 'http://127.0.0.1:9/v1'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('canonical agent save persists strategy while queue admission freezes the existing run', async () => {
  const pipeline = await startMockPipeline({ workers: 0 })
  const scope = await seedScope(pipeline.prisma, 'strategy-persistence')
  const runIds: string[] = []
  const actor = { organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId }
  const read = () => readAgentRecordForActor(pipeline.prisma, { ...actor, agentId: scope.agentId,
    isOrganizationAdmin: true })
  try {
    const managed = await updateAgentRecord(pipeline.prisma, scope.agentId, actor, {
      organizationId: scope.organizationId, contextStrategy: 'agent_managed',
    })
    assert.equal(managed?.contextStrategy, 'agent_managed')
    assert.equal((await read())?.config.contextStrategy, 'agent_managed')
    const seeded = await seedRun(pipeline.prisma, scope, 'Use the admitted strategy.')
    runIds.push(seeded.runId)
    await pipeline.enqueueRun(seeded.payload)
    const admitted = await pipeline.prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })
    assert.equal(admitted.contextStrategy, 'agent_managed')
    assert.equal(admitted.contextPolicyRevision, 'agent-managed:1')
    assert.equal(admitted.goalOwnerId, null)
    await updateAgentRecord(pipeline.prisma, scope.agentId, actor, {
      organizationId: scope.organizationId, contextStrategy: 'standard',
    })
    assert.equal((await read())?.config.contextStrategy, 'standard')
    assert.equal((await pipeline.prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })).contextStrategy,
      'agent_managed')
    await pipeline.prisma.agent.update({ where: { id: scope.agentId }, data: {
      systemManaged: true, ownerUserId: null, contextStrategy: 'agent_managed',
    } })
    assert.equal((await read())?.config.contextStrategy, 'standard')
    await assert.rejects(updateAgentRecord(pipeline.prisma, scope.agentId, actor, {
      organizationId: scope.organizationId, contextStrategy: 'agent_managed',
    }), /managed by Nessie/)
  } finally {
    try { await cleanupScope(pipeline.prisma, pipeline.pool, scope, runIds) }
    finally { await pipeline.stop() }
  }
})
