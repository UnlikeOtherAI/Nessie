import assert from 'node:assert/strict'
import test from 'node:test'

import type { InferenceResult, ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop, type BudgetLimits } from './agentic-loop.js'
import type { LoopArrivals } from './agentic-loop-types.js'
import { RunDrainedError, type LoopResumeState } from './loop-resume.js'
import { STEERED_BEFORE_DISPATCH_OUTPUT } from './tool-batch.js'

// Where the loop pauses and where what reached the run while it worked joins
// it (docs/standards/tech-and-run-budgets.md → "Active run lifecycle
// controls", "A message reaches a working run"). The database half — the claim
// and the checkpoint committed together — is `worker/test/db/run-steering.test.ts`.

const HIGH = 1_000_000

const budget = (over: Partial<BudgetLimits> = {}): BudgetLimits => ({
  maxCostCents: HIGH,
  maxIterations: HIGH,
  maxTokens: HIGH,
  maxToolCalls: HIGH,
  maxWallclockMs: HIGH,
  toolIdleLimitMs: HIGH,
  ...over,
})

const inference = (toolCalls: InferenceResult['toolCalls'], outputText: string): InferenceResult => ({
  correlationId: undefined,
  finishReason: undefined,
  invocations: [],
  model: 'test-model',
  outputText,
  provider: 'openai',
  requestId: 'req-1',
  toolCalls,
})

const toolTurn = (id = 'tc-1') => inference([{ arguments: { n: id }, toolCallId: id, toolName: 'noop' }], 'working on it')
const finalTurn = () => inference([], 'done')

const callbacks = () => ({
  onBudgetExhausted: async () => undefined,
  onIterationStart: async () => undefined,
  onTextDelta: async () => undefined,
  onToolCallEnd: async () => undefined,
  onToolCallStart: async () => undefined,
})

const executeTool = async () => ({ inputSummary: 'noop', output: 'ran', success: true })
const initialMessages: ProviderMessage[] = [{ content: 'go', role: 'user' }]

test('a pause requested before the first inference stops with a paused result and asks nothing', async () => {
  let inferences = 0
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    checkPaused: async () => true,
    executeTool,
    initialMessages,
    runInference: async () => {
      inferences += 1
      return toolTurn()
    },
    tools: [],
  })
  assert.equal(result.paused, true)
  assert.equal(result.cancelled, false)
  assert.equal(result.iterations, 0)
  assert.equal(inferences, 0)
})

test('a pause is honoured after a settled batch and keeps the partial text', async () => {
  let tools = 0
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    checkPaused: async () => tools > 0,
    executeTool: async () => {
      tools += 1
      return executeTool()
    },
    initialMessages,
    runInference: async () => toolTurn(),
    tools: [],
  })
  assert.equal(result.paused, true)
  assert.equal(result.iterations, 1)
  assert.equal(tools, 1, 'the batch in flight finished before the pause')
  assert.equal(result.finalText, 'working on it')
})

test('a cancel requested as well wins over a pause', async () => {
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    checkCancelled: async () => true,
    checkPaused: async () => true,
    executeTool,
    initialMessages,
    runInference: async () => toolTurn(),
    tools: [],
  })
  assert.equal(result.cancelled, true)
  assert.notEqual(result.paused, true)
})


// What reached the run joins it at the iteration top: after a settled batch,
// after the completion review's continuing hop, and before the first
// inference. The deliverer's own half — the claim, the chunks, the conversation
// read — is `execute/run-arrivals.test.ts` and `worker/test/db/run-*.test.ts`.

const arrivals = (deliver: LoopArrivals['deliver'], over: Partial<LoopArrivals> = {}): LoopArrivals => ({
  deliver,
  watermark: () => ({ at: '2026-10-12T09:00:00.000Z', read: [{ at: '2026-10-12T09:00:00.000Z', id: 'm-1' }] }),
  ...over,
})

test('a message waiting at the iteration top is in the very next inference, before any', async () => {
  const steered: ProviderMessage = { content: 'nejdřív jen Q3, prosím', role: 'user' }
  const seen: ProviderMessage[][] = []
  let deliveries = 0
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    arrivals: arrivals(async () => (++deliveries === 1 ? [steered] : [])),
    executeTool,
    initialMessages,
    runInference: async (messages) => {
      seen.push([...messages])
      return finalTurn()
    },
    tools: [],
  })
  assert.equal(result.finalText, 'done')
  assert.equal(seen.length, 1)
  assert.equal(seen[0]!.at(-1)?.content, 'nejdřív jen Q3, prosím', 'taken before the first inference')
})

test('a message taken after a batch is in the next inference, and the state written with it holds it', async () => {
  const steered: ProviderMessage = { content: 'skip step four', role: 'user' }
  const seen: ProviderMessage[][] = []
  const written: LoopResumeState[] = []
  let deliveries = 0
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    arrivals: arrivals(async (stateWith) => {
      deliveries += 1
      if (deliveries !== 2) return []
      written.push(stateWith([steered]))
      return [steered]
    }),
    executeTool,
    initialMessages,
    runInference: async (messages) => {
      seen.push([...messages])
      return seen.length === 1 ? toolTurn() : finalTurn()
    },
    tools: [],
  })
  assert.equal(result.finalText, 'done')
  assert.equal(deliveries, 2, 'at each iteration top: before the first inference and after the batch')
  assert.ok(!seen[0]!.some((message) => message.content === 'skip step four'))
  assert.equal(seen[1]!.at(-1)?.content, 'skip step four', 'the newest turn of the next request')
  assert.equal(written[0]!.messages.at(-1), steered)
  assert.equal(written[0]!.messages.at(-2)?.role, 'tool', 'appended after the settled batch\'s results')
  assert.equal(written[0]!.pendingToolCalls, null, 'written at a settled boundary')
  assert.equal(written[0]!.iterations, 1)
  assert.deepEqual(written[0]!.conversationWatermark?.read, [{ at: '2026-10-12T09:00:00.000Z', id: 'm-1' }],
    'every checkpoint carries how far the run has read')
})

test('drain during arrival delivery stops before advancing or asking for another inference', async () => {
  const drain = new AbortController()
  const iterations: number[] = []
  const checkpointsAfterDrain: LoopResumeState[] = []
  let deliveries = 0
  let inferences = 0
  let tools = 0
  await assert.rejects(runAgenticLoop({
    budget: budget(),
    callbacks: {
      ...callbacks(),
      onIterationStart: async (iteration) => { iterations.push(iteration) },
      onCheckpoint: async (state) => {
        if (drain.signal.aborted) checkpointsAfterDrain.push(state)
      },
    },
    arrivals: arrivals(async () => {
      if (++deliveries === 2) drain.abort()
      // A rolled-back arrival returns before the drain grace timer can fire.
      return []
    }),
    drainSignal: drain.signal,
    executeTool: async () => {
      tools += 1
      return executeTool()
    },
    initialMessages,
    runInference: async () => (++inferences === 1 ? toolTurn() : finalTurn()),
    tools: [],
  }), (error: unknown) => error instanceof RunDrainedError)
  assert.equal(deliveries, 2)
  assert.equal(inferences, 1, 'only the inference already completed before drain')
  assert.equal(tools, 1, 'the existing batch settled before drain')
  assert.deepEqual(iterations, [1], 'no new iteration begins after the failed arrival')
  assert.deepEqual(checkpointsAfterDrain, [], 'the successor inherits the settled first iteration')
})

test('a re-entered batch takes nothing; what arrived joins once its calls are answered', async () => {
  const pendingCall = { arguments: { n: 'tc-9' }, toolCallId: 'tc-9', toolName: 'noop' }
  const resume: LoopResumeState = {
    budgetRecoveryAttempted: false,
    compactionAttempts: 0,
    compactionLastIteration: null,
    elapsedMs: 0,
    invocations: [],
    iterations: 1,
    lastAssistantText: 'working on it',
    messages: [...initialMessages, { content: 'working on it', role: 'assistant', toolCalls: [pendingCall] }],
    outputFinalizationPending: false,
    outputFinalizationReason: null,
    outputFinalizationUsed: false,
    pendingToolCalls: [pendingCall],
    retriesUsed: 0,
    signatureCounts: {},
    toolCallsUsed: 0,
    toolFailureCounts: {},
    toolMs: 0,
    toolResults: {},
    woundDown: false,
  }
  let deliveries = 0
  let probes = 0
  let tools = 0
  const paused = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    checkPaused: async () => true,
    arrivals: arrivals(async () => {
      deliveries += 1
      return []
    }),
    executeTool: async () => {
      tools += 1
      return executeTool()
    },
    initialMessages,
    resume,
    runInference: async () => finalTurn(),
    tools: [],
  })
  assert.equal(paused.paused, true)
  assert.equal(tools, 1, 'the re-entered batch was answered before the pause')
  assert.equal(deliveries, 0)

  const stateAtDelivery: LoopResumeState[] = []
  const finished = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    arrivals: arrivals(async (stateWith) => {
      deliveries += 1
      stateAtDelivery.push(stateWith([]))
      return []
    }, { steeringWaiting: async () => { probes += 1; return false } }),
    dispatchesInOrder: () => true,
    executeTool,
    initialMessages,
    resume: { ...resume, messages: [...resume.messages] },
    runInference: async () => finalTurn(),
    tools: [],
  })
  assert.equal(finished.finalText, 'done')
  assert.equal(probes, 1, 'only the final answer probes, never the re-entered batch')
  assert.equal(deliveries, 1, 'never on the pass that re-enters a batch, but at the next iteration top')
  assert.equal(stateAtDelivery[0]!.messages.at(-1)?.role, 'tool', 'after the re-entered call was answered')
})

test('a queued in-order call is deferred when a steer waits, and calling it again is not a repeat', async () => {
  const steer: ProviderMessage = { content: 'nvm, skip the second machine', role: 'user' }
  const sent: string[] = []
  const seen: ProviderMessage[][] = []
  let waiting = false
  let turn = 0
  const again = { arguments: { host: 'b' }, toolName: 'executor_command' }
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    arrivals: arrivals(async () => {
      if (!waiting) return []
      waiting = false
      return [steer]
    }, { steeringWaiting: async () => waiting }),
    dispatchesInOrder: (name) => name === 'executor_command',
    executeTool: async (_name, args, toolCallId) => {
      sent.push(toolCallId)
      if (toolCallId === 'first') waiting = true
      return { inputSummary: JSON.stringify(args), output: 'ran', success: true }
    },
    initialMessages,
    runInference: async (messages) => {
      seen.push([...messages])
      turn += 1
      if (turn === 1) {
        return inference([
          { arguments: { host: 'a' }, toolCallId: 'first', toolName: 'executor_command' },
          { arguments: { q: 'x' }, toolCallId: 'beside', toolName: 'kb_search' },
          { ...again, toolCallId: 'queued' },
        ], 'two machines')
      }
      // The model calls the deferred command again, and again: neither is a
      // third identical call, because the one never sent was given back.
      if (turn === 2) return inference([{ ...again, toolCallId: 'again-1' }], 'still wanted')
      if (turn === 3) return inference([{ ...again, toolCallId: 'again-2' }], 'once more')
      return finalTurn()
    },
    tools: [],
  })
  assert.equal(result.finalText, 'done')
  assert.deepEqual(sent.sort(), ['again-1', 'again-2', 'beside', 'first'],
    'the call beside the queue ran, the queued one did not, and its re-issues did')
  const secondRequest = seen[1]!
  const deferred = secondRequest.find((message) => message.role === 'tool' && message.toolCallId === 'queued')
  assert.equal(deferred?.content, STEERED_BEFORE_DISPATCH_OUTPUT)
  assert.equal(secondRequest.at(-1)?.content, steer.content, 'the person\'s message follows the batch')
})

test('an advisory effort reminder keeps accepting what arrives until completion', async () => {
  let turn = 0
  let deliveries = 0
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 6 }),
    callbacks: callbacks(),
    arrivals: arrivals(async () => {
      deliveries += 1
      return []
    }),
    executeTool,
    initialMessages,
    runInference: async () => ++turn <= 8 ? toolTurn(`tc-${turn}`) : finalTurn(),
    tools: [],
    windDownInstruction: 'Keep the remaining work focused.',
  })
  assert.equal(result.woundDown, true)
  assert.equal(result.iterations, 9)
  assert.equal(deliveries, 9, 'every iteration top can receive what arrived, beyond the effort target')
  assert.equal(result.finalText, 'done')
})

test('a steer that arrives while the draft is reviewed changes that same run’s one answer', async () => {
  const { coverProviderInputComponent } = await import('./execute/provenanced-provider-input.js')
  const seen: ProviderMessage[][] = []
  const published: string[] = []
  let waiting = false
  const result = await runAgenticLoop({
    budget: budget(), executeTool, initialMessages, tools: [],
    callbacks: { ...callbacks(), onTextDelta: async text => { published.push(text) } },
    arrivals: arrivals(async stateWith => {
      if (!waiting) return []
      waiting = false
      const turns = ['za říjen taky', 'v eurech pls'].map(content =>
        coverProviderInputComponent({ content, role: 'user' }, 'steering_message'))
      assert.equal(stateWith(turns).messages.at(-3)?.content, 'September only')
      return turns
    }, { steeringWaiting: async () => waiting }),
    reviewCompletion: async () => {
      waiting = seen.length === 1
      return { needsFollowUp: false, reason: 'ready', invocations: [] }
    },
    runInference: async messages => {
      seen.push([...messages])
      return inference([], seen.length === 1 ? 'September only' : 'September and October in euros')
    },
  })
  assert.equal(result.iterations, 2)
  assert.deepEqual(seen[1]!.slice(-2).map(m => m.content), ['za říjen taky', 'v eurech pls'])
  assert.deepEqual(published, ['September and October in euros'])
})

test('an unavailable probe or an unclaimed steer leaves the answer intact', async () => {
  for (const steeringWaiting of [async () => true, async () => { throw new Error('probe unavailable') }]) {
    const result = await runAgenticLoop({
      arrivals: arrivals(async () => [], { steeringWaiting }),
      budget: budget(), callbacks: callbacks(), executeTool, initialMessages, tools: [],
      runInference: async () => finalTurn(),
    })
    assert.equal(result.iterations, 1)
    assert.equal(result.finalText, 'done')
  }
})
