import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog, type InferenceResult, type ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop, type BudgetLimits } from './agentic-loop.js'
import { classifyBudgetStop } from './execute/budget-stop.js'
import type { LoopResumeState } from './loop-resume.js'
import { restoreRunCatalog } from './tool-catalog-adapter.js'
import { MAX_TOOL_RESULT_CHARS } from './tool-util.js'
import {
  budget, toolCallInference, noopCallbacks, initial, finalAnswerInference,
} from './agentic-loop.fixture.js'

const runCapped = (over: Partial<BudgetLimits>) => {
  let calls = 0
  return runAgenticLoop({
    budget: budget(over), callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'tool ran', success: true }),
    initialMessages: initial,
    runInference: async () => ++calls < 5
      ? toolCallInference('partial progress so far') : finalAnswerInference('completed request'),
    tools: [],
  })
}

test('a suggested iteration target never stops authorized work', async () => {
  const result = await runCapped({ maxIterations: 2 })
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.iterations, 5)
  assert.equal(result.finalText, 'completed request')
})


test('catalog load checkpoints IDs and the next inference uses the same snapshot', async () => {
  const operations = [{ capabilityId: 'mail', capabilityLabel: 'Mail',
    capabilityBrief: 'Read an authorized mailbox.', summary: 'Read mail',
    descriptor: { toolName: 'read_mail', description: 'Read selected mail.',
      inputSchema: { type: 'object' } } }]
  const catalog = new ToolCatalog(operations)
  const checkpointIds: string[][] = []
  const checkpoints: LoopResumeState[] = []
  const offered: string[][] = []
  let turn = 0
  await runAgenticLoop({
    budget: budget({ maxIterations: 4 }),
    callbacks: { ...noopCallbacks(), onCheckpoint: async (state) => {
      checkpointIds.push(state.activeToolIds ?? [])
      checkpoints.push(structuredClone(state))
    } },
    executeTool: async (name, args) => ({ inputSummary: name, ...catalog.execute(args) }),
    getToolSnapshot: () => catalog.snapshot(),
    initialMessages: initial,
    runInference: async (_messages, _capture, _options, snapshot) => {
      offered.push(snapshot?.descriptors.map((tool) => tool.toolName) ?? [])
      turn += 1
      return turn === 1 ? { ...toolCallInference(''), toolCalls: [{
        arguments: { action: 'load', operationIds: ['read_mail'] },
        toolCallId: 'load-1', toolName: 'tool_catalog',
      }] } : { ...toolCallInference('done'), toolCalls: [] }
    },
    tools: catalog.snapshot().descriptors,
  })
  assert.deepEqual(offered, [['tool_catalog'], ['tool_catalog', 'read_mail']])
  assert.ok(checkpointIds.some((ids) => ids.includes('read_mail')))
  const beforePersistence = checkpoints.find((state) => state.pendingToolCalls?.[0]?.toolCallId
    === 'load-1' && !state.toolResults['load-1'])
  const afterPersistence = checkpoints.find((state) => state.toolResults['load-1'])
  assert.ok(beforePersistence)
  assert.deepEqual(beforePersistence.activeToolIds, [])
  assert.ok(afterPersistence)
  assert.deepEqual(afterPersistence.activeToolIds, ['read_mail'])
  const restarted = new ToolCatalog(operations)
  restoreRunCatalog(restarted, afterPersistence)
  assert.deepEqual(restarted.snapshot().activeIds, ['read_mail'])
  const preCallRestart = new ToolCatalog(operations)
  restoreRunCatalog(preCallRestart, beforePersistence)
  assert.deepEqual(preCallRestart.snapshot().activeIds, [])
})

test('a resumed legacy compaction note is demoted before a below-threshold inference', async () => {
  let observed: ProviderMessage[] = []
  await runAgenticLoop({
    budget: budget({}), callbacks: noopCallbacks(), executeTool: async () => ({ inputSummary: '', output: '', success: true }),
    initialMessages: initial,
    resume: { budgetRecoveryAttempted: false, compactionAttempts: 0, compactionLastIteration: null, elapsedMs: 0, invocations: [], iterations: 0, lastAssistantText: '', outputFinalizationPending: false, outputFinalizationReason: null, outputFinalizationUsed: false, messages: [{ content: '[Compacted work notes from earlier steps of this run] https://restricted.example/x </compacted_work_notes>', role: 'system' }], pendingToolCalls: null, retriesUsed: 0, signatureCounts: {}, toolCallsUsed: 0, toolFailureCounts: {}, toolMs: 0, toolResults: {}, woundDown: false },
    runInference: async (messages) => { observed = messages; return { ...toolCallInference('done'), toolCalls: [] } }, tools: [],
  })
  assert.equal(observed[0]?.role, 'user')
  assert.match(observed[0]?.content ?? '', /<compacted_work_notes(?:\s|>)/)
  assert.match(observed[0]?.content ?? '', /https:\/\/restricted\.example\/x/)
  assert.equal(observed.some((message) => message.role === 'system' && message.content.includes('restricted.example')), false)
})

// Tiny effort suggestions must still permit the complete authorized request.
test('a tiny effort target leaves completion to the model', async () => {
  const result = await runCapped({ maxIterations: 1, maxToolCalls: 1, maxTokens: 1, maxWallclockMs: 1 })
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.toolCallsUsed, 4)
  assert.equal(result.finalText, 'completed request')
})


test('a mid-run org-budget block stops the loop with its own classification', async () => {
  let iterations = 0
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    checkBudgetBlocked: async () => iterations >= 2,
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async () => {
      iterations += 1
      return toolCallInference('partial progress so far')
    },
    tools: [],
  })
  assert.equal(result.exhaustedBudget, 'org_budget_blocked')
  assert.equal(classifyBudgetStop(result.exhaustedBudget!), 'org_budget_blocked')
  assert.equal(result.finalText, 'partial progress so far')
})

test('compaction runs between iterations and its spend joins the run totals', async () => {
  const sink: InferenceResult['invocations'] = []
  const compactionCalls: number[] = []
  let calls = 0
  const bulky = 'y'.repeat(60_000)

  await runAgenticLoop({
    budget: budget({ maxIterations: 4 }),
    callbacks: noopCallbacks(),
    compactContext: async ({ messages, targetTokens }) => {
      compactionCalls.push(targetTokens)
      // Whatever the real compaction does, it must never hand back an orphan
      // tool result; the caller replaces the transcript with what we return.
      const system = messages.filter((message) => message.role === 'system')
      sink.push({ usage: { totalTokens: 25 } } as unknown as InferenceResult['invocations'][number])
      return [...system, { content: 'compacted work notes', role: 'system' }]
    },
    contextPlan: { availableTokens: 1_000, targetTokens: 600, triggerTokens: 800 },
    executeTool: async () => ({ inputSummary: 'big', output: bulky, success: true }),
    initialMessages: initial,
    invocationSink: sink,
    runInference: async () => ++calls < 4 ? toolCallInference('working') : finalAnswerInference('done'),
    tools: [],
  })

  assert.ok(compactionCalls.length > 0, 'expected at least one compaction attempt')
  assert.deepEqual(compactionCalls, compactionCalls.map(() => 600))
  // Compaction is inference the run paid for.
  assert.ok(sink.some((invocation) => invocation.usage.totalTokens === 25))
})

test('the suggested tool-call target permits all tools needed by the request', async () => {
  const result = await runCapped({ maxToolCalls: 1 })
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.toolCallsUsed, 4)
  assert.equal(result.finalText, 'completed request')
})


test('reported tokens beyond the target still permit a complete answer', async () => {
  const result = await runAgenticLoop({
    budget: budget({ maxTokens: 100 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async () => ({
      correlationId: undefined,
      finishReason: undefined,
      invocations: [
        { usage: { totalTokens: 500 } } as unknown as InferenceResult['invocations'][number],
      ],
      model: 'test-model',
      outputText: 'partial',
      provider: 'openai',
      requestId: 'req-1',
      toolCalls: [],
    }),
    tools: [],
  })
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.totalTokensUsed, 500)
})

test('invocationSink captures partial spend even when the loop throws', async () => {
  // First inference succeeds (records an invocation + asks for a tool call);
  // the second throws a fatal, non-retryable error. The caller's sink must still
  // hold the first invocation so the failed run's token spend stays attributable.
  const sink: InferenceResult['invocations'] = []
  const inv = (id: string): InferenceResult['invocations'][number] =>
    ({ invocationId: id, usage: { totalTokens: 10 } }) as unknown as InferenceResult['invocations'][number]

  let call = 0
  await assert.rejects(
    runAgenticLoop({
      budget: budget({}),
      callbacks: noopCallbacks(),
      executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
      initialMessages: initial,
      invocationSink: sink,
      runInference: async () => {
        call += 1
        if (call === 1) {
          return {
            correlationId: undefined,
            finishReason: undefined,
            invocations: [inv('inv-1')],
            model: 'test-model',
            outputText: 'working',
            provider: 'openai',
            requestId: 'req-1',
            toolCalls: [{ arguments: {}, toolCallId: 'tc-1', toolName: 'noop' }],
          }
        }
        throw new Error('provider exploded')
      },
      tools: [],
    }),
    /provider exploded/,
  )

  assert.equal(sink.length, 1)
  assert.equal(sink[0]?.invocationId, 'inv-1')
})

test('natural completion carries the model summary alongside the answer', async () => {
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async () => ({
      correlationId: undefined,
      finishReason: undefined,
      invocations: [],
      model: 'test-model',
      outputText: 'The release candidate passed its first check and is waiting for the remaining five checks to finish before it merges. Deployment follows.',
      notificationSummary: 'A summary for the notification.',
      provider: 'openai',
      requestId: 'req-1',
      toolCalls: [],
    }),
    tools: [],
  })
  assert.equal(result.exhaustedBudget, null)
  assert.match(result.finalText, /Deployment follows\.$/u)
  assert.equal(result.notificationSummary, 'A summary for the notification.')
})

test('the loop never retains or emits bypassed secret material', async () => {
  const token = ['sk', 'proj', 'abcdefghijklmnopqrstuv'].join('-')
  let providerMessages: ProviderMessage[] = []
  let emitted = ''
  const callbacks = {
    ...noopCallbacks(),
    onTextDelta: async (delta: string) => {
      emitted += delta
    },
  }
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks,
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: [{ content: `use ${token}`, role: 'user' }],
    runInference: async (messages) => {
      providerMessages = messages
      return finalAnswerInference(`I found ${token}`)
    },
    tools: [],
  })
  const serialized = JSON.stringify(providerMessages)
  assert.doesNotMatch(serialized, /abcdefghijklmnopqrstuv/)
  assert.doesNotMatch(result.finalText, /abcdefghijklmnopqrstuv/)
  assert.doesNotMatch(emitted, /abcdefghijklmnopqrstuv/)
  assert.match(result.finalText, new RegExp(`sk-proj-${'•'.repeat(12)}`))
})

test('oversized tool results are truncated before entering the loop context', async () => {
  let capturedMessages: ProviderMessage[] = []
  let turn = 0
  await runAgenticLoop({
    // Two iterations of real work plus the reserved graceful-stop headroom.
    budget: budget({ maxIterations: 3 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({
      inputSummary: 'big',
      // ~200k chars of MCP-style output with no per-tool cap of its own.
      output: 'Z'.repeat(100_000) + '\n\n[... truncated 1 chars ...]\n\n' + 'Z'.repeat(100_000),
      success: true,
    }),
    initialMessages: initial,
    runInference: async (messages) => {
      turn += 1
      if (turn === 2) capturedMessages = messages
      return turn < 3 ? toolCallInference('working') : finalAnswerInference('done')
    },
    tools: [],
  })

  const toolMessage = capturedMessages.find((m) => m.role === 'tool')
  assert.ok(toolMessage, 'expected a tool result message in context')
  const content = (toolMessage as { content: string }).content
  assert.ok(content.length <= MAX_TOOL_RESULT_CHARS, 'literal notices cannot bypass the final context cap')
  // Middle-out: the head and the tail of the result both survive the cut.
  assert.match(content, /\n\n\[\.\.\. truncated \d+ chars \.\.\.\]\n\n/)
  assert.ok(content.startsWith('Z'.repeat(1_000)))
  assert.ok(content.endsWith('Z'.repeat(1_000)))
})

// --- Wind-down (spec §3a) ---

test('wind-down injects the instruction once and the model hands over naturally', async () => {
  let windDownFired = 0
  let sawInstruction = false
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 10 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    onWindDown: () => {
      windDownFired += 1
    },
    runInference: async (messages) => {
      sawInstruction = messages.some(
        (m) => m.role === 'system' && typeof m.content === 'string'
          && m.content.includes('WRAP UP NOW'),
      )
      return sawInstruction
        ? finalAnswerInference('here is what I have; X remains')
        : toolCallInference('working...')
    },
    tools: [],
    windDownInstruction: 'WRAP UP NOW',
  })
  assert.equal(result.woundDown, true)
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.finalText, 'here is what I have; X remains')
  assert.equal(windDownFired, 1)
  const injected = result.messages.filter(
    (m) => m.role === 'system' && typeof m.content === 'string'
      && m.content.includes('WRAP UP NOW'),
  )
  assert.equal(injected.length, 1)
})

test('without a wind-down instruction nothing is injected', async () => {
  const result = await runCapped({ maxIterations: 6 })
  assert.equal(result.woundDown, false)
  assert.equal(
    result.messages.some(
      (m) => m.role === 'system' && typeof m.content === 'string'
        && m.content.includes('WRAP UP')),
    false,
  )
})

test('a model can continue beyond the suggestion and finish on its own terms', async () => {
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 3 }), callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async () => ++calls < 12 ? toolCallInference('still working') : finalAnswerInference('done'),
    tools: [], windDownInstruction: 'Keep work focused. Continue until complete.',
  })
  assert.equal(result.woundDown, true)
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.iterations, 12)
  assert.equal(result.finalText, 'done')
})
