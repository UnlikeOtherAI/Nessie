import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  InferenceResult, ProviderMessage, RunDecisionEvaluator, ToolCatalogSnapshot, ToolSchemaDescriptor,
} from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { runAgenticLoop } from '../agentic-loop.js'
import { coverProviderInputComponent, providerInputAdapterOf } from './provenanced-provider-input.js'
import type { RunInference, RunUtilityOptions } from './run-inference.js'
import { createRunLoopLifecycle } from './run-loop-lifecycle.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ExecutionDependencies, RunContext } from './types.js'


type Lane = RunInference['lane']
type Request = { messages: ProviderMessage[]; tools: ToolSchemaDescriptor[]; options?: RunUtilityOptions }

const response = (outputText: string, toolCalls: InferenceResult['toolCalls'] = []): InferenceResult => ({
  outputText, toolCalls, invocations: [], model: 'fixture', provider: 'openai', requestId: 'fixture', finishReason: 'stop',
})
const tools: ToolSchemaDescriptor[] = [
  { toolName: 'disk_read', description: 'Read the disk size.', inputSchema: { type: 'object', properties: {} } },
  { toolName: 'tool_catalog', description: 'Find more tools.', inputSchema: { type: 'object', properties: {} } },
]
const snapshot: ToolCatalogSnapshot = {
  revision: 'r1',
  activeIds: ['disk_read'],
  activeFingerprints: {},
  descriptors: tools,
  instructions: '',
  schemaBytes: 10,
  schemaTokens: 3,
}
// The persona, a recalled memory and the stored request: everything the main
// call sends, including what a digest leaves out.
const transcript = (): ProviderMessage[] => [
  coverProviderInputComponent({ role: 'system', content: 'You are Disk Keeper.' }, 'prompt_system'),
  coverProviderInputComponent({ role: 'system', content: 'Recalled: the disk was 2 TB last year.' }, 'memory'),
  coverProviderInputComponent({ role: 'user', content: 'Kolik máme místa na disku? pls chekni' }, 'conversation'),
]
const context = {
  agent: { id: 'agent', name: 'Disk Keeper' },
  run: { id: 'run', goalBudgetRootRunId: null, delegationAwaitingResults: false, threadId: 'thread' },
} as unknown as RunContext
const payload = {
  actorContext: { actor: { actorId: 'person', actorType: 'user' }, actionContext: { requestId: 'r' } },
  interactive: false,
} as unknown as RunExecuteJobPayload

/**
 * The main run's own wiring: the lifecycle's completion review, driven by the
 * agentic loop, with a disk read before the answer.
 */
const runTurn = async (lane: Lane, input: {
  reviews: string[]
  decide?: RunDecisionEvaluator | null
}) => {
  const mainCalls: Request[] = []
  const reviewCalls: Request[] = []
  let turn = 0
  const inference = {
    lane,
    decide: input.decide ?? null,
    runUtility: async (messages: ProviderMessage[], offered: ToolSchemaDescriptor[], options?: RunUtilityOptions) => {
      reviewCalls.push({ messages: [...messages], tools: offered, ...(options ? { options } : {}) })
      return response(input.reviews[reviewCalls.length - 1]!)
    },
  } as unknown as RunInference
  const lifecycle = createRunLoopLifecycle({ prisma: {} } as unknown as ExecutionDependencies, payload, context, {
    conversation: { reader: {} as never, watermark: null },
    crashCheckpoint: {} as never, describeTool: () => '', inference, invocationSink: [],
    normalizeToolName: (name) => name, steeringRequesterUserId: null,
    thinkingRecorder: { appendStatus: async () => {} } as unknown as ThinkingRecorder,
  })
  const result = await runAgenticLoop({
    budget: { maxIterations: 10, maxToolCalls: 10, maxWallclockMs: 60_000,
      maxTokens: 100_000, maxCostCents: 100_000, toolIdleLimitMs: 1_000 },
    callbacks: { onIterationStart: async () => {}, onTextDelta: async () => {}, onBudgetExhausted: async () => {},
      onToolCallStart: async () => {}, onToolCallEnd: async () => {} },
    initialMessages: transcript(),
    tools: [],
    getToolSnapshot: () => snapshot,
    executeTool: async () => ({ success: true, inputSummary: 'disk', output: '1 TB free' }),
    runInference: async (messages, _captured, _options, sent) => {
      mainCalls.push({ messages: [...messages], tools: sent!.descriptors })
      turn += 1
      return turn === 1
        ? response('', [{ toolName: 'disk_read', toolCallId: 'disk-1', arguments: {} }])
        : response('Na disku zbývá 1 TB.')
    },
    reviewCompletion: lifecycle.reviewCompletion!,
  })
  return { mainCalls, reviewCalls, result }
}

test('the local review continues the main call: same messages and tools, its answer, one review turn', async () => {
  const { mainCalls, reviewCalls, result } = await runTurn('local', {
    reviews: ['{"needsFollowUp":false,"reason":"Velikost disku je v odpovědi."}'],
  })
  assert.equal(result.finalText, 'Na disku zbývá 1 TB.')
  assert.equal(reviewCalls.length, 1)
  const main = mainCalls.at(-1)!
  const review = reviewCalls[0]!
  assert.equal(review.messages.length, main.messages.length + 2)
  assert.deepEqual(review.messages.slice(0, main.messages.length), main.messages)
  main.messages.forEach((message, index) => assert.equal(review.messages[index], message, 'the same turn objects'))
  assert.deepEqual(review.tools, main.tools, 'the main call\'s own descriptors, in order')
  const [answer, task] = review.messages.slice(main.messages.length)
  assert.deepEqual({ role: answer!.role, content: answer!.content }, { role: 'assistant', content: 'Na disku zbývá 1 TB.' })
  assert.equal(providerInputAdapterOf(answer!), 'assistant_output')
  assert.equal(task!.role, 'user')
  assert.equal(providerInputAdapterOf(task!), 'completion_review')
  assert.match(task!.content ?? '', /^\[nessie\.follow_up_review\.v1\]/)
  assert.match(task!.content ?? '', /"method":"automatic_answer_delivery","destination":"channel"/)
  assert.deepEqual(review.options?.responseFormat, { type: 'json_object' })
  assert.equal(review.options?.utilityPurpose, 'follow_up_review')
  assert.equal(review.options?.continuesMainCall, true)
})

test('a cloud review asks Jev first, then an independent strict JSON reviewer over the evidence digest', async () => {
  let asked = 0
  const decide: RunDecisionEvaluator = async () => {
    asked += 1
    return { completion: { type: 'choice', choice: 'complete', probabilities: { complete: 0.6 } } }
  }
  const { reviewCalls } = await runTurn('cloud', {
    decide, reviews: ['{"needsFollowUp":false,"reason":"Done."}'],
  })
  assert.equal(asked, 1, 'Jev is consulted before the generative review')
  const [review] = reviewCalls
  assert.equal(review!.messages.length, 2)
  const system = review!.messages[0]!.content ?? ''
  assert.match(system, /You are an independent reviewer/)
  assert.match(system, /a boolean, never a string/)
  assert.match(system, /at most 800 characters/)
  assert.match(system, /automatically publishes an accepted final answer/)
  const digest = JSON.parse(review!.messages[1]!.content!) as Record<string, unknown>
  assert.equal(digest.proposedFinalAnswer, 'Na disku zbývá 1 TB.')
  assert.deepEqual((digest.latestRequest as { content: string }).content, 'Kolik máme místa na disku? pls chekni')
  assert.deepEqual(review!.tools, [])
  assert.equal(review!.options?.continuesMainCall, undefined)
})

for (const lane of ['local', 'cloud'] as const) {
  test(`a malformed review answer gets one corrective request on the ${lane} lane`, async () => {
    const { reviewCalls, result } = await runTurn(lane, {
      reviews: ['Sure! The answer looks complete.', '{"needsFollowUp":false,"reason":"Complete."}'],
    })
    assert.equal(result.finalText, 'Na disku zbývá 1 TB.')
    assert.equal(reviewCalls.length, 2)
    const [first, second] = reviewCalls
    assert.equal(second!.messages.length, first!.messages.length + 1)
    assert.deepEqual(second!.messages.slice(0, first!.messages.length), first!.messages)
    assert.match(second!.messages.at(-1)!.content ?? '', /Your previous review failed validation/)
    assert.match(second!.messages.at(-1)!.content ?? '', /Sure! The answer looks complete\./)
    assert.deepEqual(second!.tools, first!.tools)
    assert.equal(second!.options?.continuesMainCall, lane === 'local' ? true : undefined)
  })
}
