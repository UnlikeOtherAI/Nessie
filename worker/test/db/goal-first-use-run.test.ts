import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { getGoal } from '@nessie/team-admin'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { catalogTurn, startOneOnOneHarness, type OneOnOneHarness, type ScriptedTurn } from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

const ORIGINAL = '  Please create an explicit Goal Ω-009: explain eclipses.\nKeep my exact instructions.  '
const ANSWER = 'A lunar eclipse shadows the Moon; a solar eclipse covers the Sun.'
const SPEC = { schemaVersion: 1, objective: 'Explain eclipses',
  criteria: [{ id: 'answer', requirement: 'Explain lunar and solar eclipses.', required: true }] }
const call = (toolName: string, args: Record<string, unknown>): ScriptedTurn => ({ text: '',
  toolCalls: [{ toolName, arguments: args, toolCallId: randomUUID() }] })
let harness: OneOnOneHarness | null = null
const useHarness = async () => harness ??= await startOneOnOneHarness()

runDatabaseTest('first-use create_goal, answer and completion settle in the real runner without another paid request', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, ORIGINAL)
  const evidence = { criterionId: 'answer', result: 'satisfied', evidence: { kind: 'answer', messageId: '' } }
  h.script([
    catalogTurn('Loading Goal controls.', randomUUID(), { action: 'load', operationIds: ['create_goal', 'update_goal'] }),
    call('create_goal', { spec: SPEC }),
    call('update_goal', { action: 'complete', revision: 1, answer: ANSWER }),
    call('update_goal', { action: 'complete', revision: 1, evidence: [evidence] }),
  ], async (_body, index) => {
    if (index !== 3) return
    const answer = await h.prisma.message.findFirstOrThrow({ where: { threadId: room.threadId,
      role: 'assistant', content: ANSWER, metadata: { path: ['runId'], equals: started.runId } } })
    evidence.evidence.messageId = answer.id
  })
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  assert(run.goalOwnerId)
  assert.equal((await getGoal(h.prisma, started.payload.actorContext,
    { kind: 'outcome_job', id: run.goalOwnerId })).state, 'complete')
  assert.equal(h.requests.length, 4)
  assert.equal(h.inferenceRequests.length, 4, 'settled Goal receives no follow-up or other utility inference')
  const provider = JSON.parse(h.requests[2]!) as { messages: Array<{ content?: string }> }
  assert(provider.messages.some(message => message.content?.includes(ORIGINAL)), 'next real request has exact assignment')
  const view = await readContextView(h.prisma, started.runId)
  assert.equal((await h.prisma.message.findUniqueOrThrow({ where: { id: evidence.evidence.messageId } })).content,
    ANSWER, 'the native answer evidence retains its exact bytes')
  assert(view?.manifest.blocks.some(block => block.messages.some(message => message.toolCalls
    ?.some(tool => tool.arguments.answer === ANSWER))), 'the completed answer tool exchange is durable')
  assert(view?.manifest.blocks.some(block => block.messages.some(message => message.role === 'tool'
    && message.content?.includes('"state":"complete"'))), 'completed owner receipt survives terminal capture')
})

for (const action of ['waiting', 'blocked'] as const) {
  runDatabaseTest(`Goal ${action} settles its physical turn without failure or another paid request`, async t => {
    const h = await useHarness()
    const room = await h.seedRoom(t)
    const started = await h.startRun(room, ORIGINAL)
    const suspension: Record<string, unknown> = { reason: action === 'waiting' ? 'helper' : 'blocked',
      detail: action === 'waiting' ? 'Waiting for the existing helper.' : 'The required evidence is unavailable.' }
    h.script([
      catalogTurn('Loading Goal controls.', randomUUID(), { action: 'load', operationIds: ['create_goal', 'update_goal'] }),
      call('create_goal', { spec: SPEC }),
      call('update_goal', { action, revision: 1, suspension }),
    ], async (_body, index) => {
      if (action !== 'waiting' || index !== 2) return
      const helper = await h.prisma.agentDelegation.create({ data: { organizationId: room.organizationId,
        rootRunId: started.runId, parentRunId: started.runId, coordinatorAgentId: room.agentId,
        targetAgentId: room.agentId, status: 'awaiting_input', depth: 1, kind: 'specialist',
        correlationKey: randomUUID(), brief: 'Obtain eclipse evidence.', actorContext: started.payload.actorContext,
        returnThreadId: room.threadId } })
      suspension.dependencyId = helper.id
    })
    await h.pipeline.enqueueRun(started.payload)
    await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert.equal(run.status, 'completed')
    assert(run.goalOwnerId)
    assert.equal((await getGoal(h.prisma, started.payload.actorContext,
      { kind: 'outcome_job', id: run.goalOwnerId })).state, action)
    assert.equal(h.requests.length, 3)
    assert.equal(h.inferenceRequests.length, 3, 'parked Goal invokes neither main nor completion-review inference')
    const view = await readContextView(h.prisma, started.runId)
    assert(view?.manifest.blocks.some(block => block.messages.some(message => message.role === 'tool'
      && message.content?.includes(`"state":"${action}"`))))
  })
}
runDatabaseTest('first-use Goal harness teardown', async () => { await harness?.close(); harness = null })
