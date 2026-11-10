import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { dispatchGoalContinuation, settleGoalTurn } from '../../src/run/outcome-jobs/goal-dispatch.js'
import { returnDelegationResults } from '../../src/run/delegation/return.js'
import { getGoal, updateGoal } from '@nessie/team-admin'
import { readContextView } from '../../src/run/execute/context-state-store.js'
import { threadLabelOf, withThreadLabel } from '../../src/run/execute/thread-token.js'
import { ExplicitGoalIntentAdmissionError, loadExplicitGoalIntent } from '../../src/run/execute/explicit-goal-intent.js'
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
// A Goal pause or amendment flags the running turn; the run's one-second
// Stop/Pause watch (`run-control.ts`) then ends the model call in flight. The
// call that saw the flag is held past the watch, so it is always that call.
const holdPastRunControl = () => delay(2_500)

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

runDatabaseTest('Set goal auto-offers create_goal and blocks other tools until the real owner is bound', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Založ cíl: vysvětli zatmění Měsíce.')
  await h.prisma.message.update({ where: { id: started.messageId }, data: {
    metadata: { authorship: 'person', explicitGoalIntent: true },
  } })
  h.script([
    call('get_goal', {}),
    call('create_goal', { spec: SPEC }),
    catalogTurn('', randomUUID(), { action: 'load', operationIds: ['get_goal'] }),
    call('get_goal', {}),
    { text: 'The goal is underway.' },
  ])
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert(run.goalOwnerId)
  assert.equal(run.status, 'completed')
  const firstRequest = JSON.parse(h.requests[0]!) as { tools: Array<{ function?: { name: string } }>;
    messages: Array<{ content?: string }> }
  assert(firstRequest.tools.some(tool => tool.function?.name === 'create_goal'),
    'the explicit action makes the canonical operation callable before catalogue exploration')
  assert(firstRequest.messages.some(message => message.content?.includes('The person chose Set goal.')))
  const calls = await h.prisma.toolCall.findMany({ where: { runId: run.id }, orderBy: { startedAt: 'asc' } })
  assert(calls.some(row => row.toolName === 'get_goal' && row.outputPreview?.includes('GOAL_SETUP_REQUIRED')))
  assert(calls.some(row => row.toolName === 'create_goal' && row.success === true))
  assert(calls.some(row => row.toolName === 'get_goal' && row.success === true))
})

runDatabaseTest('a later pending human message cannot hide the earlier persisted Set goal choice', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Set goal: explain eclipses.')
  await h.prisma.message.update({ where: { id: started.messageId }, data: {
    metadata: { authorship: 'person', explicitGoalIntent: true },
  } })
  const later = await h.prisma.message.create({ data: {
    content: 'Also, what time is it?', metadata: { authorship: 'person' },
    role: 'user', threadId: room.threadId, userId: room.people[0]!,
  } })
  await assert.rejects(loadExplicitGoalIntent(h.prisma, {
    payload: { ...started.payload, messageId: later.id, batchMessageIds: [started.messageId, later.id] },
    runId: started.runId, threadId: room.threadId,
  }), ExplicitGoalIntentAdmissionError)
})

for (const waitingStatus of ['waiting_input', 'waiting_approval'] as const) {
  runDatabaseTest(`Goal completion requires every criterion and resolved ${waitingStatus} in the real runner`, async t => {
    const h = await useHarness()
    const room = await h.seedRoom(t)
    const started = await h.startRun(room, ORIGINAL)
    const evidence = ['answer', 'comparison'].map(criterionId => ({ criterionId, result: 'satisfied',
      evidence: { kind: 'answer', messageId: '' } }))
    const dependencyId = randomUUID()
    const spec = { ...SPEC, criteria: [...SPEC.criteria,
      { id: 'comparison', requirement: 'Compare the two eclipse types.', required: true }] }
    h.script([
      catalogTurn('Loading Goal controls.', randomUUID(), { action: 'load', operationIds: ['create_goal', 'update_goal'] }),
      call('create_goal', { spec }),
      call('update_goal', { action: 'complete', revision: 1, answer: ANSWER }),
      call('update_goal', { action: 'complete', revision: 1, evidence: [evidence[0]!] }),
      call('update_goal', { action: 'complete', revision: 1, evidence }),
      call('update_goal', { action: 'complete', revision: 1, answer: `${ANSWER} Both types depend on alignment.` }),
      call('update_goal', { action: 'complete', revision: 1, evidence }),
    ], async (_body, index) => {
      if (index >= 4) {
        const receipt = await h.prisma.toolCall.findFirstOrThrow({ where: { runId: started.runId,
          toolName: 'update_goal' }, orderBy: { startedAt: 'desc' } })
        if (index === 4) assert.match(receipt.outputPreview ?? '', /comparison/)
        else if (index === 5) assert.match(receipt.outputPreview ?? '', /remains unresolved/)
        else if (index > 6) assert.fail(`Final completion did not settle: ${receipt.outputPreview}`)
      }
      if (index === 3) {
        const answer = await h.prisma.message.findFirstOrThrow({ where: { threadId: room.threadId,
          role: 'assistant', content: ANSWER, metadata: { path: ['runId'], equals: started.runId } } })
        for (const row of evidence) row.evidence.messageId = answer.id
      }
      if (index === 4) await h.prisma.run.create({ data: { id: dependencyId, agentId: room.agentId,
        threadId: room.threadId, goalBudgetRootRunId: started.runId, status: waitingStatus } })
      if (index === 6) {
        const answer = await h.prisma.message.findFirstOrThrow({ where: { threadId: room.threadId,
          role: 'assistant', content: `${ANSWER} Both types depend on alignment.`,
          metadata: { path: ['runId'], equals: started.runId } } })
        for (const row of evidence) row.evidence.messageId = answer.id
      }
      if (index === 5) {
        const root = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
        assert(root.goalOwnerId)
        assert.notEqual((await getGoal(h.prisma, started.payload.actorContext,
          { kind: 'outcome_job', id: root.goalOwnerId })).state, 'complete',
        'an unresolved durable dependency cannot be reported complete')
        await h.prisma.run.update({ where: { id: dependencyId }, data: {
          status: 'completed' } })
      }
    })
    await h.pipeline.enqueueRun(started.payload)
    await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
    const root = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert(root.goalOwnerId)
    const goal = await getGoal(h.prisma, started.payload.actorContext,
      { kind: 'outcome_job', id: root.goalOwnerId })
    assert.equal(goal.state, 'complete')
    const calls = await h.prisma.toolCall.findMany({ where: { runId: root.id, toolName: 'update_goal' },
      orderBy: { startedAt: 'asc' } })
    assert.equal(calls.length, 5)
    assert.match(calls[1]!.outputPreview ?? '', /comparison/)
    assert.match(calls[2]!.outputPreview ?? '', /remains unresolved/)
    assert.equal(calls[3]!.success, true, 'fresh answer evidence is persisted after resolving the wait')
    assert.equal(calls[4]!.success, true)
    assert.equal(h.inferenceRequests.length, 7, 'completion makes no additional review or summary request')
  })
}

runDatabaseTest('human Goal Pause and Resume finish the same protected assignment without renewing allowance', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, ORIGINAL)
  let ownerId = ''
  h.script([
    catalogTurn('', randomUUID(), { action: 'load', operationIds: ['create_goal', 'update_goal'] }),
    call('create_goal', { spec: SPEC }),
    catalogTurn('Recorded work before the human pause.', randomUUID()),
  ], async (_body, index) => {
    if (index !== 2) return
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert(run.goalOwnerId)
    ownerId = run.goalOwnerId
    await updateGoal(h.prisma, started.payload.actorContext, { kind: 'outcome_job', id: ownerId },
      { revision: 1, action: 'pause' })
    await holdPastRunControl()
  })
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const owner = { kind: 'outcome_job' as const, id: ownerId }
  assert.equal((await getGoal(h.prisma, started.payload.actorContext, owner)).state, 'paused')
  const root = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: root.id } })
  assert.equal(checkpoint.reason, 'paused')
  const before = await readContextView(h.prisma, root.id)
  assert(before)
  const protectedBefore = before.manifest.blocks.filter(block => block.retention === 'protected'
    && block.kind !== 'directory')
  const resumedGoal = await updateGoal(h.prisma, started.payload.actorContext, owner, { revision: 1, action: 'resume' })
  assert.equal(resumedGoal.state, 'active')
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: root.id } })).goalBudgetState,
    root.goalBudgetState, 'human Resume changes no spending or outstanding liability')
  const wake = await h.prisma.queueJob.findFirstOrThrow({ where: { topic: 'goal.dispatch',
    payload: { path: ['owner', 'id'], equals: ownerId } }, orderBy: { enqueuedAt: 'desc' } })
  const resumedId = await dispatchGoalContinuation(h.prisma, wake.payload)
  assert(resumedId)
  assert.equal(await dispatchGoalContinuation(h.prisma, wake.payload), null, 'the wake cannot claim twice')
  const execution = await h.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: resumedId } } })
  const evidence = { criterionId: 'answer', result: 'satisfied', evidence: { kind: 'answer', messageId: '' } }
  const resumedTurns: ScriptedTurn[] = [
    catalogTurn('', randomUUID(), { action: 'load', operationIds: ['update_goal'] }),
    call('update_goal', { action: 'complete', revision: 1, answer: ANSWER }),
    call('update_goal', { action: 'complete', revision: 1, evidence: [evidence] }),
  ]
  h.script(resumedTurns, async (body, index) => {
    if (index === 0) {
      // Mock-LLM's stateless cursor includes the actually inherited assistant history.
      const history = JSON.parse(body) as { messages: Array<{ role: string }> }
      const priorTurns = history.messages.filter(message => message.role === 'assistant').length
      resumedTurns.unshift(...Array.from({ length: priorTurns }, () => ({ text: 'Prior fixture turn.' })))
    }
    if (index !== 2) return
    evidence.evidence.messageId = (await h.prisma.message.findFirstOrThrow({ where: { threadId: room.threadId,
      role: 'assistant', content: ANSWER, metadata: { path: ['runId'], equals: resumedId } } })).id
  })
  await h.executeRunJob(h.pipeline.deps, RunExecuteJobPayloadSchema.parse(execution.payload),
    { attempt: 1, maxAttempts: 3 })
  const resumed = await h.prisma.run.findUniqueOrThrow({ where: { id: resumedId } })
  assert.equal(resumed.status, 'completed')
  assert.equal(resumed.goalOwnerId, ownerId)
  assert.equal(resumed.goalBudgetRootRunId, root.id)
  assert.equal(resumed.continuationOfRunId, root.id)
  assert.equal(resumed.contextStrategy, root.contextStrategy)
  assert.equal(resumed.goalRevision, 1)
  assert.equal((await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } }))
    .consumedByRunId, resumed.id)
  const view = await readContextView(h.prisma, resumed.id)
  assert(view)
  for (const block of protectedBefore) {
    const id = block.kind === 'instructions' && !block.id.startsWith('assignment-instructions:')
      ? `assignment-instructions:${ownerId}:${root.id}:${block.id}` : block.id
    const carried = view.manifest.blocks.find(candidate => candidate.id === id)
    assert.equal(carried?.hash, block.hash, `frozen ${block.kind} bytes`)
    assert.deepEqual(carried?.sources, block.sources, 'frozen source lineage stays exact')
    assert.deepEqual(carried?.messages, block.messages)
  }
  // The person's exact bytes, after the thread label every transcript turn opens with.
  const asked = withThreadLabel(threadLabelOf(await h.prisma.message.findUniqueOrThrow({
    where: { id: started.messageId }, select: { id: true, rootMessageId: true, createdAt: true } })), ORIGINAL)
  assert(JSON.parse(h.requests[0]!).messages.some((message: { content?: string }) => message.content === asked))
  assert.equal((await getGoal(h.prisma, started.payload.actorContext, owner)).state, 'complete')
  assert.equal(h.inferenceRequests.length, 3)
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
runDatabaseTest('a live amendment closes the old physical turn while retaining its immutable assignment and current wake', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, ORIGINAL)
  let protectedBefore: Array<{ id: string; hash: string }> = []
  const work = 'Recorded meaningful eclipse work before the amendment boundary Ω.'
  h.script([
    catalogTurn('Loading Goal controls.', randomUUID(), { action: 'load', operationIds: ['create_goal'] }),
    call('create_goal', { spec: SPEC }),
    catalogTurn(work, randomUUID()),
    { text: 'A reply the amendment interrupts.' },
  ], async (_body, index) => {
    if (index !== 3) return
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert(run.goalOwnerId)
    const before = await readContextView(h.prisma, started.runId)
    assert(before)
    protectedBefore = before.manifest.blocks.filter(block => block.retention === 'protected')
      .map(({ id, hash }) => ({ id, hash }))
    await updateGoal(h.prisma, started.payload.actorContext, { kind: 'outcome_job', id: run.goalOwnerId },
      { revision: 1, action: 'amend', sourceRunId: started.runId,
        spec: { ...SPEC, schemaVersion: 1, objective: 'Explain eclipses and safe viewing',
          criteria: [...SPEC.criteria, { id: 'safety', requirement: 'Explain safe viewing.', required: true }] } })
    await holdPastRunControl()
  })
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed', 'superseded work finishes gracefully rather than failing assignment admission')
  assert(run.goalOwnerId)
  const goal = await getGoal(h.prisma, started.payload.actorContext, { kind: 'outcome_job', id: run.goalOwnerId })
  assert.equal(goal.revision, 2)
  assert.equal(goal.state, 'active')
  assert.equal(h.requests.length, 4)
  assert.equal(h.inferenceRequests.length, 4, 'the old assignment gets no further main or review inference')
  const view = await readContextView(h.prisma, started.runId)
  assert(view)
  assert.equal(view.goalRevision, 1)
  assert.deepEqual(view.manifest.blocks.filter(block => block.retention === 'protected')
    .map(({ id, hash }) => ({ id, hash })), protectedBefore)
  assert(view.manifest.blocks.some(block => block.messages.some(message => message.content === work)))
  assert(await h.prisma.queueJob.findFirst({ where: { topic: 'goal.dispatch', AND: [
    { payload: { path: ['owner', 'id'], equals: run.goalOwnerId } },
    { payload: { path: ['revision'], equals: 2 } },
  ] } }), 'the canonical current revision wake remains durable')
})
runDatabaseTest('Goal Pause during a text-only provider response ends it and keeps the checkpoint and notice', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, ORIGINAL)
  const work = 'Meaningful partial eclipse work retained at the Goal pause boundary Ω.'
  h.script([
    catalogTurn('Loading Goal controls.', randomUUID(), { action: 'load', operationIds: ['create_goal'] }),
    call('create_goal', { spec: SPEC }),
    catalogTurn(work, randomUUID()),
    { text: 'A reply the pause interrupts.' },
  ], async (_body, index) => {
    if (index !== 3) return
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert(run.goalOwnerId)
    await updateGoal(h.prisma, started.payload.actorContext, { kind: 'outcome_job', id: run.goalOwnerId },
      { revision: 1, action: 'pause' })
    await holdPastRunControl()
  })
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  assert(run.goalOwnerId)
  assert.equal((await getGoal(h.prisma, started.payload.actorContext,
    { kind: 'outcome_job', id: run.goalOwnerId })).state, 'paused')
  assert.equal((await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: run.id } })).reason, 'paused')
  assert.equal(h.requests.length, 4)
  assert.equal(h.inferenceRequests.length, 4)
  const view = await readContextView(h.prisma, started.runId)
  assert(view?.manifest.blocks.some(block => block.messages.some(message => message.content === work)))
  assert(await h.prisma.message.findFirst({ where: { threadId: room.threadId, role: 'assistant',
    content: { contains: work }, metadata: { path: ['runStop', 'stopReason'], equals: 'paused' } } }))
})
runDatabaseTest('a real Goal turn admits two sibling helpers and returns once without requiring a handover checkpoint', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, ORIGINAL)
  h.script([
    catalogTurn('Loading Goal and helper controls.', randomUUID(),
      { action: 'load', operationIds: ['create_goal', 'spawn_subtask'] }),
    call('create_goal', { spec: SPEC }),
    { text: 'The two helpers will obtain independent evidence.', toolCalls: [
      { toolName: 'spawn_subtask', toolCallId: randomUUID(), arguments: {
        task: 'Check lunar eclipse evidence.', capabilityIds: ['channels'] } },
      { toolName: 'spawn_subtask', toolCallId: randomUUID(), arguments: {
        task: 'Check solar eclipse evidence.', capabilityIds: ['channels'] } },
    ] },
  ])
  await h.pipeline.enqueueRun(started.payload)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  const parent = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(parent.status, 'completed')
  assert(parent.goalOwnerId)
  const helpers = await h.prisma.agentDelegation.findMany({ where: { parentRunId: parent.id },
    orderBy: { createdAt: 'asc' } })
  assert.equal(helpers.length, 2, 'the first helper wait cannot suppress a sibling in the same admitted batch')
  assert.equal(h.requests.length, 3)
  assert.equal(h.inferenceRequests.length, 3)
  assert.equal(await h.prisma.runCheckpoint.findUnique({ where: { runId: parent.id } }), null,
    'a normal completed helper turn uses its existing durable view, without a redundant checkpoint')
  const view = await readContextView(h.prisma, parent.id)
  assert(view?.manifest.blocks.some(block => block.messages.some(message =>
    message.toolCalls?.filter(tool => tool.toolName === 'spawn_subtask').length === 2)))
  await settleGoalTurn(h.prisma, started.payload, { toolCalls: 2 })
  const dispatch = { owner: { kind: 'outcome_job', id: parent.goalOwnerId }, revision: 1,
    cursor: 0, sourceRunId: parent.id, actorContext: started.payload.actorContext }
  assert.equal(await dispatchGoalContinuation(h.prisma, dispatch), null)
  const failed = await h.prisma.agentDelegation.update({ where: { id: helpers[0]!.id },
    data: { status: 'failed', error: 'Required source unavailable.' } })
  const cancelled = await h.prisma.agentDelegation.update({ where: { id: helpers[1]!.id },
    data: { status: 'cancelled', error: 'The helper was cancelled.' } })
  for (const helper of [failed, cancelled]) {
    if (helper.targetRunId) await h.prisma.run.update({ where: { id: helper.targetRunId },
      data: { status: helper.status === 'failed' ? 'failed' : 'cancelled', finishedAt: new Date() } })
  }
  const [stale] = await Promise.all([dispatchGoalContinuation(h.prisma, dispatch),
    returnDelegationResults(h.prisma, failed), returnDelegationResults(h.prisma, cancelled)])
  assert.equal(stale, null)
  const successors = await h.prisma.run.findMany({ where: { continuationOfRunId: parent.id } })
  assert.equal(successors.length, 1)
  assert.equal(successors[0]!.goalOwnerId, parent.goalOwnerId)
  assert.equal(successors[0]!.goalBudgetRootRunId, parent.id)
  const queued = await h.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: successors[0]!.id } } })
  assert.equal(RunExecuteJobPayloadSchema.parse(queued.payload).runId, successors[0]!.id)
})
runDatabaseTest('first-use Goal harness teardown', async () => { await harness?.close(); harness = null })
