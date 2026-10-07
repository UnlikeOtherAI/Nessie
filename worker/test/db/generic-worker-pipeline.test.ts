import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { MockScenario } from '@nessie/mock-llm'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

runDatabaseTest('generic worker executes a real fixture effect and returns its scoped receipt to the parent', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.' }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: () => scenario })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'generic-worker-pipeline')
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: {
      model: 'parent-selected-model', provider: 'openai', effort: 'high',
    } })
    const seeded = await seedRun(prisma, scope, 'Hele nastav připomínku, dík. Samej task, žádný další pomocníci.')
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const call = (toolName: string, args: Record<string, unknown>) => ({ text: '', latencyMs: 0,
      toolCalls: [{ toolCallId: randomUUID(), toolName, arguments: args }],
      usage: { inputTokens: 100, outputTokens: 20 } })
    const answer = (text: string) => Array.from({ length: 8 }, () => ({ text, latencyMs: 0,
      usage: { inputTokens: 100, outputTokens: 20 } }))
    const execute = async (runId: string, turns: unknown[]) => {
      scenario = parseScenario({ name: `worker-${runId}`, turns })
      const queued = await prisma.queueJob.findFirstOrThrow({ where: {
        topic: 'run.execute', payload: { path: ['runId'], equals: runId },
      } })
      await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(queued.payload), { attempt: 1, maxAttempts: 3 })
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'completed')
    }
    await pipeline.enqueueRun(seeded.payload)
    await execute(seeded.runId, [call('tool_catalog', { action: 'load', operationIds: ['spawn_subtask'] }),
      call('spawn_subtask', { task: 'Nastav přesně jednu připomínku na 2031-01-01 a vrať doklad.',
        capabilityIds: ['scheduling'], expectedOutput: 'Exact persisted reminder and scoped receipt' }),
      ...answer('The helper is preparing the reminder.')])
    await sweepAgentDelegations(prisma)
    const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: seeded.runId } })
    assert(assignment.targetRunId)
    const admitted = assignment.workerAssignment as { model: { model: string; effort: string }; task: string }
    assert.equal(admitted.model.model, 'parent-selected-model')
    assert.equal(admitted.model.effort, 'high')
    assert.equal(admitted.task, 'Nastav přesně jednu připomínku na 2031-01-01 a vrať doklad.')
    await execute(assignment.targetRunId, [call('tool_catalog', { action: 'load', operationIds: ['schedule_task', 'worker_report'] }),
      call('schedule_task', { name: 'Generic worker reminder', instructions: 'Post the fixture reminder.',
        schedule: { at: '2031-01-01T09:00:00Z', kind: 'once' } }),
      call('worker_report', { version: 1, state: 'complete', summary: 'One reminder persisted.',
        evidence: [{ kind: 'run', id: assignment.targetRunId }] }), ...answer('One reminder persisted.')])
    const effects = await prisma.agentTrigger.findMany({ where: { agentId: assignment.targetAgentId } })
    assert.equal(effects.length, 1, 'the worker must create exactly one actual fixture reminder')
    const stored = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    const receipt = stored.workerResult as { state: string; provenance: { runId: string }; usage: unknown[] }
    assert.equal(receipt.state, 'complete')
    assert.equal(receipt.provenance.runId, assignment.targetRunId)
    assert(receipt.usage.length > 0, 'usage must come from physical provider ledger rows')
    await sweepAgentDelegations(prisma)
    const returned = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: seeded.runId } })
    assert.equal(returned.agentId, scope.agentId)
    assert.equal(returned.goalBudgetRootRunId, seeded.runId)
    assert((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })).deliveredAt)
    const usage = await prisma.tokenLedgerEvent.findMany({ where: { runId: assignment.targetRunId }, select: { model: true } })
    assert(usage.length > 0)
    assert(usage.every(row => row.model === 'parent-selected-model'))
  } finally {
    const runs = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } }, select: { id: true } })
    await cleanupScope(prisma, pipeline.pool, scope, runs.map(run => run.id))
    await pipeline.stop()
    await server.close()
  }
})
