// The live lane must meter shared-client calls as well as executeRunJob.
// This local provider proves accounting wiring, not model quality.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { runDatabaseTest } from './support.js'

runDatabaseTest('live learning records direct shared-client chat and embedding usage', async (t) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const model = await createMockLlmServer({ scenario: parseScenario({ name: 'learning-usage',
    turns: [{ text: 'Unused main lane.' }],
    utility: { text: 'Usage callback probe.', usage: { inputTokens: 17, outputTokens: 4 } },
  }) })
  t.after(() => model.close())
  process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
  process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
  process.env['OPENAI_API_KEY'] = 'mock-token'
  process.env['NESSIE_MODEL_BASE_URL'] = `${model.url}/v1`
  process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL'] ?? ''
  const { startMockPipeline, seedScope, cleanupScope } = await import('../../test-harness/pipeline.js')
  const pipeline = await startMockPipeline({ workers: 0, recordModelUsage: true })
  t.after(() => pipeline.stop())
  const scope = await seedScope(pipeline.prisma, 'learning-usage')
  try {
    const usage = { organizationId: scope.organizationId, actorId: scope.userId, actorType: 'user' as const,
      userId: scope.userId, teamId: scope.teamId, agentId: scope.agentId,
      requestId: randomUUID(), systemComponent: 'learning-usage-test' }
    assert.equal(await pipeline.deps.modelClient.chat([{ role: 'user', content: 'Usage probe.' }],
      { usage }), 'Usage callback probe.')
    const vector = await pipeline.deps.modelClient.embed('Embedding usage probe.', { usage })
    assert.ok(vector.length > 0)
    const rows = await pipeline.prisma.tokenLedgerEvent.findMany({ where: { organizationId: scope.organizationId },
      select: { operationType: true, inputTokens: true, outputTokens: true, inferenceInvocationId: true } })
    assert.equal(rows.length, 2, 'one row for each physical shared-client call')
    assert.equal(new Set(rows.map(row => row.inferenceInvocationId)).size, 2)
    const embedding = rows.find(row => row.operationType === 'embedding')
    assert.equal(embedding?.inputTokens, 1, 'the provider embedding usage was persisted')
    assert.equal(embedding?.outputTokens, 0)
    const chat = rows.find(row => row.operationType === 'chat')
    assert.equal(chat?.inputTokens, 17, 'the provider chat usage was persisted unchanged')
    assert.equal(chat?.outputTokens, 4)
  } finally {
    await cleanupScope(pipeline.prisma, pipeline.pool, scope, [])
  }
})
