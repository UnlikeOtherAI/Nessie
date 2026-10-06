import assert from 'node:assert/strict'
import test from 'node:test'

import type { InferenceResult, ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop, type BudgetLimits } from './agentic-loop.js'
import type { LoopResumeState } from './loop-resume.js'

// Where the loop pauses and where it takes a message its person sent while it
// worked (docs/standards/tech-and-run-budgets.md → "Active run lifecycle
// controls", "A message reaches a working run"). The database half — the claim
// and the checkpoint committed together — is `worker/test/db/run-steering.test.ts`.

const HIGH = 1_000_000

const budget = (over: Partial<BudgetLimits> = {}): BudgetLimits => ({
  maxCostCents: HIGH,
  maxIterations: HIGH,
  maxTokens: HIGH,
  maxToolCalls: HIGH,
  maxWallclockMs: HIGH,
  toolTimeoutMs: HIGH,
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
  let probes = 0
  let tools = 0
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    // Not at the first iteration's top; at the boundary after its batch.
    checkPaused: async () => ++probes >= 2,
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

test('a message taken after a batch is in the next inference, and the state written with it holds it', async () => {
  const steered: ProviderMessage = { content: 'skip step four', role: 'user' }
  const seen: ProviderMessage[][] = []
  const written: LoopResumeState[] = []
  let deliveries = 0
  const result = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    deliverSteering: async (stateWith) => {
      deliveries += 1
      if (deliveries > 1) return []
      written.push(stateWith([steered]))
      return [steered]
    },
    executeTool,
    initialMessages,
    runInference: async (messages) => {
      seen.push([...messages])
      return seen.length === 1 ? toolTurn() : finalTurn()
    },
    tools: [],
  })
  assert.equal(result.finalText, 'done')
  assert.equal(deliveries, 1, 'only after a batch; the final answer has none')
  assert.ok(!seen[0]!.some((message) => message.content === 'skip step four'))
  assert.equal(seen[1]!.at(-1)?.content, 'skip step four', 'the newest turn of the next request')
  assert.equal(written[0]!.messages.at(-1), steered)
  assert.equal(written[0]!.pendingToolCalls, null, 'written at a settled boundary')
  assert.equal(written[0]!.iterations, 1)
})

test('a re-entered batch takes no message, and a pause waits for it to be answered', async () => {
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
  let tools = 0
  const paused = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    checkPaused: async () => true,
    deliverSteering: async () => {
      deliveries += 1
      return []
    },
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

  const finished = await runAgenticLoop({
    budget: budget(),
    callbacks: callbacks(),
    deliverSteering: async () => {
      deliveries += 1
      return []
    },
    executeTool,
    initialMessages,
    resume: { ...resume, messages: [...resume.messages] },
    runInference: async () => finalTurn(),
    tools: [],
  })
  assert.equal(finished.finalText, 'done')
  assert.equal(deliveries, 0, 'never on the pass that re-enters a batch')
})

test('a run winding down takes nothing new', async () => {
  let turn = 0
  let deliveries = 0
  const result = await runAgenticLoop({
    // Winds down at the top of iteration five and stops before iteration six.
    budget: budget({ maxIterations: 6 }),
    callbacks: callbacks(),
    deliverSteering: async () => {
      deliveries += 1
      return []
    },
    executeTool,
    initialMessages,
    runInference: async () => toolTurn(`tc-${++turn}`),
    tools: [],
    windDownInstruction: 'finish now',
  })
  assert.equal(result.woundDown, true)
  assert.equal(result.iterations, 5)
  assert.equal(deliveries, 4, 'after each batch before the wind-down, none after it')
})
