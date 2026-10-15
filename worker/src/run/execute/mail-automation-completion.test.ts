import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, makeContext, makeDeps, makePayload, PLAN_ID, ROOT_MESSAGE_ID, RUN_ID, USER_ID } from './completion-delivery.fixture.js'
import { registerExecutorFence, withRunExecutorFence } from './lifecycle.js'
import { handleRunLoopOutcome } from './run-outcome.js'
import type { RunContext } from './types.js'
import type { RunInference } from './run-inference.js'
import { createRunLoopLifecycle } from './run-loop-lifecycle.js'
import { CORRECTABLE_TOOL_FAILURE_EVENT, CORRECTABLE_TOOL_FAILURE_REVOKED_EVENT } from './tool-events.js'

test('unattended mail withholds text deltas while interactive chat keeps its normal stream', async () => {
  for (const mailAutomation of [true, false]) {
    const { deps, sse } = makeDeps()
    const lifecycle = createRunLoopLifecycle(deps, makePayload(), { ...makeContext(), mailAutomation }, {
      conversation: { reader: {} as never, watermark: null }, crashCheckpoint: {} as never,
      describeTool: {} as never, invocationSink: [], normalizeToolName: name => name,
      inference: { consumeStreamedFlag: () => false } as RunInference,
      steeringRequesterUserId: null, thinkingRecorder: {} as never,
    })
    await lifecycle.callbacks?.onTextDelta?.('Rien à signaler, tout est fait.')
    assert.deepEqual(sse.map(event => event.event), mailAutomation ? [] : ['stream.delta'])
  }
})

test('quiet unattended mail preserves completion audit and suppresses text, done reactions and watch rows', async () => {
  const { deps, messageCreates, queuedPayloads, sse, ws } = makeDeps()
  const events: unknown[] = []
  deps.prisma.taskEvent.create = (async (input: unknown) => { events.push(input); return {} }) as never
  await complete(deps, makeContext(ROOT_MESSAGE_ID), 'Hotovo, nabídku jsem označil jako přečtenou.', {
    concludedQuietly: true, mailOutcome: 'silent', markedDone: true,
    rollingWatch: { triggerId: PLAN_ID },
  })
  assert.equal(messageCreates.length, 0)
  assert.deepEqual(queuedPayloads[0]?.delivery, { kind: 'silent' })
  assert.deepEqual(ws, [])
  assert.deepEqual(sse, [])
  assert.ok(events.some(event => (event as { data: { eventType: string } }).data.eventType === 'run.mail_outcome'))
})

test('a meaningful unattended mail reply carries its deferred authorized doorway in the one final message', async () => {
  const { deps, messageCreates, queuedPayloads } = makeDeps()
  const doorway = { source: 'mailbox', mode: 'account', accountId: USER_ID }
  await complete(deps, makeContext(), 'Please review this draft.', {
    mailOutcome: 'notify', messageMetadata: { mailSurfaceDoorway: doorway },
  })
  assert.equal(messageCreates.length, 1)
  assert.deepEqual(messageCreates[0]!.data.metadata, { mailSurfaceDoorway: doorway, postedByRunId: RUN_ID })
  assert.equal((queuedPayloads[0]?.delivery as { kind: string }).kind, 'message')
})


const finishMail = async (context: RunContext, finalText: string, runUtility: RunInference['runUtility'],
  configure?: (deps: ReturnType<typeof makeDeps>['deps']) => void) => {
  const captured = makeDeps()
  configure?.(captured.deps)
  const outcome = await withRunExecutorFence(context.run.id, async () => {
    registerExecutorFence(context.run.id, RUN_ID)
    return handleRunLoopOutcome(captured.deps, makePayload(), context, {
      documentStream: {} as never, handoffLocator: null,
      inference: { runUtility, decide: null } as RunInference, invocations: [],
      loopResult: { finalText, invocations: [], iterations: 1, toolCallsUsed: 1, messages: [],
        cancelled: false, exhaustedBudget: null, woundDown: false, totalTokensUsed: 0,
        effectiveTokensUsed: 0, cacheReadTokens: 0, totalCostCents: 0, toolMs: 0, wallclockMs: 0 },
      planContext: { planId: PLAN_ID, rootStepId: ROOT_MESSAGE_ID },
      prompt: 'Nabídky práce přečti a nepiš nic dalšího.', reacted: false,
      setup: { memories: [] } as never, streamStarted: false,
    })
  })
  assert.equal(outcome, 'completed')
  return captured
}

test('mail loop success consumes the structured model decision and queues silent audited completion', async () => {
  const context = { ...makeContext(), mailAutomation: true }
  let judged = 0
  const call: RunInference['runUtility'] = async (messages) => {
    const request = JSON.parse(messages[1]!.content as string)
    assert.equal(request.instruction, 'Nabídky práce přečti a nepiš nic dalšího.')
    assert.equal(request.finalAnswer, 'Označil jsem náborovou nabídku jako přečtenou. Žádná odpověď není potřeba.')
    judged += 1
    return { outputText: '{"outcome":"silent"}', invocations: [], model: 'fixture', provider: 'openai',
      requestId: 'mail-outcome-judgement', toolCalls: [] }
  }
  const c = await finishMail(context, 'Označil jsem náborovou nabídku jako přečtenou. Žádná odpověď není potřeba.', call)
  assert.equal(judged, 1)
  assert.equal(c.messageCreates.length, 0)
  assert.deepEqual(c.queuedPayloads[0]?.delivery, { kind: 'silent' })
})

test('failed mail tools remain visible without allowing the disposition model to suppress them', async () => {
  const context = { ...makeContext(), mailAutomation: true, mailAutomationNeedsAttention: true }
  const call = (async () => { assert.fail('a failed tool cannot be judged silent') }) as RunInference['runUtility']
  const c = await finishMail(context, 'The mailbox needs reconnecting before I can mark that message read.', call)
  assert.equal(c.messageCreates.length, 1)
  assert.equal((c.queuedPayloads[0]?.delivery as { kind: string }).kind, 'message')
})

test('a posted compose decision is the delivered answer and adds no prose completion behind it', async () => {
  const context = { ...makeContext(), mailAutomation: true, mailAutomationNeedsAttention: true,
    mailDecisionCardDelivered: true }
  const call = (async () => { assert.fail('the published decision remains visible') }) as RunInference['runUtility']
  const c = await finishMail(context, 'Please choose Send, Edit or Cancel.', call)
  assert.equal(c.messageCreates.length, 0, 'the card was already posted by its tool')
  assert.deepEqual(c.queuedPayloads[0]?.delivery, { kind: 'silent' })
})

test('a tool failure after a posted compose decision still delivers its failure notice', async () => {
  const context = { ...makeContext(), mailAutomation: true, mailAutomationNeedsAttention: true,
    mailAutomationToolFailed: true, mailDecisionCardDelivered: true }
  const call = (async () => { assert.fail('a failed tool cannot be judged silent') }) as RunInference['runUtility']
  const c = await finishMail(context, 'The mailbox disconnected before the remaining action could finish.', call)
  assert.equal(c.messageCreates.length, 1)
  assert.equal((c.queuedPayloads[0]?.delivery as { kind: string }).kind, 'message')
})

test('a persisted discovery correction does not add an acknowledgement behind a delivered mail form', async () => {
  for (const unresolvedActionFailure of [false, true]) {
    const context = { ...makeContext(), mailAutomation: true }
    const call = (async () => { assert.fail('the durable form is already visible') }) as RunInference['runUtility']
    const c = await finishMail(context, unresolvedActionFailure ? 'A later mail action failed.'
      : 'The reply form is posted and waiting for you.', call, deps => {
      deps.prisma.taskEvent.findMany = (async (query: unknown) => {
        assert.deepEqual(query, { where: { taskId: context.task.id,
          eventType: { in: [CORRECTABLE_TOOL_FAILURE_EVENT, CORRECTABLE_TOOL_FAILURE_REVOKED_EVENT] },
          payload: { path: ['runId'], equals: context.run.id } }, select: { payload: true, eventType: true } })
        return [{ eventType: CORRECTABLE_TOOL_FAILURE_EVENT,
          payload: { runId: context.run.id, toolCallId: ROOT_MESSAGE_ID } }]
      }) as never
      deps.prisma.agentCard.findFirst = (async () => ({ id: ROOT_MESSAGE_ID })) as never
      deps.prisma.toolCall.findFirst = (async (query: { where: { id: unknown } }) => {
        assert.deepEqual(query.where.id, { notIn: [ROOT_MESSAGE_ID] })
        return unresolvedActionFailure ? { id: PLAN_ID } : null
      }) as never
    })
    assert.equal(c.messageCreates.length, unresolvedActionFailure ? 1 : 0)
    assert.equal((c.queuedPayloads[0]?.delivery as { kind: string }).kind,
      unresolvedActionFailure ? 'message' : 'silent')
  }
})

test('interactive chat keeps its final answer after a card and never consults unattended-mail classification', async () => {
  const call = (async () => { assert.fail('ordinary chat has no mail outcome judgement') }) as RunInference['runUtility']
  const c = await finishMail(makeContext(), 'I prepared the requested reply.', call, deps => {
    deps.prisma.taskEvent.findMany = (async () => { assert.fail('this is human chat') }) as never
  })
  assert.equal(c.messageCreates.length, 1)
})

test('a scheduled watch concludes silently without a routine status row, while written blockers remain visible', async () => {
  const context = makeContext()
  context.run.triggerId = PLAN_ID
  const call = (async () => { assert.fail('quiet completion needs no extra output classification') }) as RunInference['runUtility']
  const quiet = await finishMail(context, '✅', call)
  assert.equal(quiet.messageCreates.length, 0)
  assert.deepEqual(quiet.queuedPayloads[0]?.delivery, { kind: 'silent' })
  assert.deepEqual(quiet.sse, [])
  const blocked = await finishMail(context, 'Nemám přístup k dokumentu, prosím sdílej ho.', call)
  assert.equal(blocked.messageCreates.length, 1)
  assert.equal((blocked.queuedPayloads[0]?.delivery as { kind: string }).kind, 'message')
})

test('saved unattended watches withhold provisional output until the final delivery decision', async () => {
  const { deps, sse } = makeDeps()
  const context = makeContext()
  context.run.triggerId = PLAN_ID
  const lifecycle = createRunLoopLifecycle(deps, makePayload(), context, {
    conversation: { reader: {} as never, watermark: null }, crashCheckpoint: {} as never,
    describeTool: {} as never, invocationSink: [], normalizeToolName: name => name,
    inference: { consumeStreamedFlag: () => false } as RunInference,
    steeringRequesterUserId: null, thinkingRecorder: {} as never,
  })
  await lifecycle.callbacks?.onTextDelta?.('✅')
  assert.deepEqual(sse, [])
})

test('a crash-resumed mail run restores its posted card and failed-tool notice from exact run-owned audit', async () => {
  for (const failed of [false, true]) {
    const context = { ...makeContext(), mailAutomation: true }
    const call = (async () => { assert.fail('the durable decision or failure requires attention') }) as RunInference['runUtility']
    const c = await finishMail(context, 'A remaining mailbox action failed.', call, deps => {
      const run = { agentId: context.agent.id, threadId: context.run.threadId,
        thread: { channel: { organizationId: context.channel.organizationId } } }
      deps.prisma.agentCard.findFirst = (async (query: unknown) => {
        assert.deepEqual(query, { where: { runId: context.run.id, agentId: context.agent.id,
          threadId: context.run.threadId, organizationId: context.channel.organizationId, run,
          spec: { path: ['service', 'key'], equals: 'mail' } }, select: { id: true } })
        return { id: ROOT_MESSAGE_ID }
      }) as never
      deps.prisma.toolCall.findFirst = (async (query: unknown) => {
        assert.deepEqual(query, { where: { runId: context.run.id, agentId: context.agent.id,
          success: false, run }, select: { id: true } })
        return failed ? { id: ROOT_MESSAGE_ID } : null
      }) as never
    })
    assert.equal(c.messageCreates.length, failed ? 1 : 0)
    assert.equal((c.queuedPayloads[0]?.delivery as { kind: string }).kind, failed ? 'message' : 'silent')
  }
})
