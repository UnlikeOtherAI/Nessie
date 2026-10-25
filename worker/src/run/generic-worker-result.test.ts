import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { temporaryWorkerFixture } from './temporary-worker.test-support.js'
import { runWorkerReportTool } from './generic-worker-result.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

test('worker result rejects fabricated or out-of-assignment evidence before persisting', async () => {
  const f = temporaryWorkerFixture()
  let writes = 0
  const assignment = { id: randomUUID(), rootRunId: f.parentRun.id, targetRunId: f.parentRun.id,
    workerAssignment: { version: 1, task: 'Fill', capabilityIds: ['connected-apps'], expectedOutput: 'Receipt',
      authorityAgentId: f.parent.id, executionIdentity: 'temporary_agent', model: {
        version: 1, lane: 'cloud', provider: 'openai', model: 'exact', effort: 'high' } }, status: 'working' }
  const tx = { ...f.prisma, agentDelegation: {
    findFirstOrThrow: async () => assignment, findUniqueOrThrow: async () => assignment,
    update: async () => { writes += 1 },
  }, toolCall: { count: async () => 0 }, agentCard: { count: async () => 0 },
  tokenLedgerEvent: { findMany: async () => [] } }
  const context = { ...f.context, prisma: {
    ...tx, $transaction: async (work: (db: typeof tx) => unknown) => work(tx),
  } } as unknown as BuiltinToolRuntimeContext
  await assert.rejects(runWorkerReportTool(context, { version: 1, state: 'complete', summary: 'Done',
    evidence: [{ kind: 'tool_call', id: randomUUID() }] }), /unavailable in this assignment/)
  assert.equal(writes, 0)
  await assert.rejects(runWorkerReportTool(context, { version: 1, state: 'partial', summary: 'Research done.' }),
    error => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /evidence array/)
      assert.ok(error.message.includes(JSON.stringify({ kind: 'run', id: f.context.run.id })))
      return true
    })
  await assert.rejects(runWorkerReportTool(context, { version: 1, state: 'waiting', summary: 'Need login',
    evidence: [] }), /Register the exact/)
  assert.equal(writes, 0)
})
