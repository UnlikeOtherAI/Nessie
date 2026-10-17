import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { dispatchGoalContinuation } from '../../src/run/outcome-jobs/goal-dispatch.js'
import { catalogTurn, startOneOnOneHarness, type OneOnOneRoom } from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('a real Goal turn with two helpers returns once without manufacturing a parent checkpoint', async t => {
  const h = await startOneOnOneHarness()
  let room: OneOnOneRoom
  try {
    room = await h.seedRoom(t)
  } catch (error) {
    // seedRoom registers its database cleanup before creating related rows.
    // Register process teardown after that cleanup even when seeding rejects.
    t.after(() => h.close())
    throw error
  }
  t.after(() => h.close())
  const started = await h.startRun(room, 'Create a Goal and verify the supplied labels with two helpers.')
  const suspension = { reason: 'helper', detail: 'Await both label checks.', dependencyId: '' }
  h.script([
    catalogTurn('', randomUUID(), { action: 'load', operationIds: ['create_goal', 'spawn_subtask', 'update_goal'] }),
    { text: '', toolCalls: [{ toolCallId: randomUUID(), toolName: 'create_goal', arguments: {
      spec: { schemaVersion: 1, objective: 'Verify both supplied labels', criteria: [
        { id: 'labels', requirement: 'Return verified label A and label B.', required: true },
      ] },
    } }] },
    { text: '', toolCalls: ['A', 'B'].map(label => ({ toolCallId: randomUUID(), toolName: 'spawn_subtask',
      arguments: { task: `Return the supplied label ${label}.`, capabilityIds: ['channels'] } })) },
    { text: '', toolCalls: [{ toolCallId: randomUUID(), toolName: 'update_goal',
      arguments: { action: 'waiting', revision: 1, suspension } }] },
  ], async (_body, index) => {
    if (index === 3) suspension.dependencyId = (await h.prisma.agentDelegation.findFirstOrThrow({
      where: { parentRunId: started.runId }, orderBy: { createdAt: 'asc' },
    })).id
  })
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const parent = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(parent.status, 'completed')
  assert(parent.goalOwnerId)
  assert.equal(await h.prisma.runCheckpoint.count({ where: { runId: parent.id } }), 0)
  const dispatch = { owner: { kind: 'outcome_job' as const, id: parent.goalOwnerId }, revision: 1, cursor: 0,
    sourceRunId: parent.id, actorContext: started.payload.actorContext }
  assert.equal(await dispatchGoalContinuation(h.prisma, dispatch), null)
  await sweepAgentDelegations(h.prisma)
  const helpers = await h.prisma.agentDelegation.findMany({ where: { parentRunId: parent.id } })
  assert.equal(helpers.length, 2)
  for (const helper of helpers) {
    assert(helper.targetRunId)
    const job = await h.prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'run.execute', payload: { path: ['runId'], equals: helper.targetRunId },
    } })
    h.script([
      catalogTurn('', randomUUID(), { action: 'load', operationIds: ['worker_report'] }),
      { text: '', toolCalls: [{ toolCallId: randomUUID(), toolName: 'worker_report', arguments: {
        version: 1, state: 'complete', summary: helper.brief, evidence: [],
      } }] },
      { text: 'Verified the supplied label.' },
    ])
    await h.executeRunJob(h.pipeline.deps, RunExecuteJobPayloadSchema.parse(job.payload), {
      attempt: 1, maxAttempts: 3,
    })
    assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: helper.targetRunId } })).status, 'completed')
  }
  await Promise.all([sweepAgentDelegations(h.prisma), sweepAgentDelegations(h.prisma),
    dispatchGoalContinuation(h.prisma, dispatch)])
  const successors = await h.prisma.run.findMany({ where: { continuationOfRunId: parent.id } })
  assert.equal(successors.length, 1)
  assert.equal(successors[0]!.goalBudgetRootRunId, parent.id)
  assert.equal(successors[0]!.goalOwnerId, parent.goalOwnerId)
  assert.equal(await h.prisma.agentDelegation.count({ where: { parentRunId: parent.id, deliveredAt: null } }), 0)
  assert.equal(await dispatchGoalContinuation(h.prisma, dispatch), null)
})

// Exercise cleanup after the run that first imports and captures the mock
// provider configuration. Worker modules remain cached in this process, so a
// closed one-off endpoint must not precede a second harness that expects fresh
// inference configuration.
runDatabaseTest('the one-on-one harness closes after room seeding fails', async (t) => {
  const h = await startOneOnOneHarness()
  try {
    await assert.rejects(h.seedRoom(t, Number.POSITIVE_INFINITY), /Invalid array length/u)
  } finally {
    t.after(h.close)
  }
  t.after(() => assert.equal(h.isClosed(), true))
})
