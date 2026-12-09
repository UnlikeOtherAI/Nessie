import assert from 'node:assert/strict'
import test from 'node:test'
import { type InferenceResult, type ProviderMessage } from '@nessie/runtime'
import {
  runAgenticLoop,
  EMPTY_OUTPUT_FINALIZATION_INSTRUCTION,
  EMPTY_OUTPUT_TERMINAL_MESSAGE,
  OUTPUT_LENGTH_FINALIZATION_INSTRUCTION,
  OUTPUT_LENGTH_UNFINISHED_WORK_INSTRUCTION,
} from './agentic-loop.js'
import type { LoopResumeState } from './loop-resume.js'
import {
  resumeStateFrom, budget, toolCallInference, noopCallbacks, initial, finalAnswerInference,
} from './agentic-loop.fixture.js'

// A real window far above these transcripts: only output admission condenses.
const roomyWindow = { windowTokens: 128_000, answerReserveTokens: 4_000, reservedInstructionTokens: 0 }

test('provider length recovery remains available beyond the suggested token target', async () => {
  let dispatched = 0, calls = 0
  const result = await runAgenticLoop({
    budget: budget({ maxTokens: 100 }), callbacks: noopCallbacks(),
    executeTool: async () => { dispatched++; return { inputSummary: '', output: '', success: true } },
    initialMessages: initial,
    runInference: async () => ++calls === 1 ? {
      ...toolCallInference('research findings retained'), finishReason: 'length',
      invocations: [{ usage: { totalTokens: 100 } } as InferenceResult['invocations'][number]],
    } : finalAnswerInference('complete findings'), tools: [],
  })
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.finalText, 'complete findings')
  assert.equal(dispatched, 0, 'incomplete provider tool frames are never executed')
  assert.equal(calls, 2)
})


test('answer reserve triggers compaction before the ordinary context threshold', async () => {
  let compactions = 0
  await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    compactContext: async () => {
      compactions += 1
      return [{ content: 'compacted evidence', role: 'system' }]
    },
    contextPlan: { availableTokens: 100, targetTokens: 60, ...roomyWindow },
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: [{ content: 'x'.repeat(200), role: 'user' }],
    maxOutputTokens: 80,
    runInference: async () => finalAnswerInference('answer'),
    tools: [],
  })
  assert.equal(compactions, 1)
})

test('compaction spend beyond a target still permits the main model call', async () => {
  const sink: InferenceResult['invocations'] = []
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({ maxTokens: 100 }),
    callbacks: noopCallbacks(),
    compactContext: async () => {
      sink.push({ usage: { totalTokens: 90 } } as InferenceResult['invocations'][number])
      return [{ content: 'compacted', role: 'system' }]
    },
    // The save line sits at 20 tokens, so the run condenses before its first call.
    contextPlan: { availableTokens: 100, targetTokens: 60, windowTokens: 6_020, answerReserveTokens: 0,
      reservedInstructionTokens: 0 },
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: [{ content: 'x'.repeat(100), role: 'user' }],
    invocationSink: sink,
    maxOutputTokens: 10,
    runInference: async () => {
      calls += 1
      return finalAnswerInference('must not run')
    },
    tools: [],
  })
  assert.equal(calls, 1)
  assert.equal(result.exhaustedBudget, null)
})

test('a token target cannot consume actual model output capacity', async () => {
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({ maxTokens: 10 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    invocationSink: [{ usage: { totalTokens: 5 } } as InferenceResult['invocations'][number]],
    maxOutputTokens: 4,
    runInference: async () => {
      calls += 1
      return finalAnswerInference('must not run')
    },
    tools: [],
  })
  assert.equal(calls, 1)
  assert.equal(result.exhaustedBudget, null)
})

test('spent token targets preserve context, output capacity and checkpoint resume', async () => {
  let compactions = 0
  const checkpoints: LoopResumeState[] = []
  const input = {
    budget: budget({ maxTokens: 1 }), callbacks: { ...noopCallbacks(),
      onCheckpoint: async (state: LoopResumeState) => { checkpoints.push(structuredClone(state)) } },
    compactContext: async () => { compactions++; return [{ content: 'unneeded', role: 'system' as const }] },
    contextPlan: { availableTokens: 1_000, targetTokens: 600, ...roomyWindow },
    executeTool: async () => ({ inputSummary: '', output: '', success: true }),
    initialMessages: [{ content: 'retained evidence', role: 'user' as const }], maxOutputTokens: 80,
    runInference: async (
      _messages: ProviderMessage[], _captured: unknown, options: { maxOutputTokens?: number } | undefined,
    ) => {
      assert.equal(options?.maxOutputTokens, 80)
      return finalAnswerInference('complete answer')
    }, tools: [],
  }
  const result = await runAgenticLoop(input)
  const resumed = await runAgenticLoop({ ...input, resume: checkpoints[0] })
  assert.equal(compactions, 0)
  assert.equal(result.exhaustedBudget, null)
  assert.equal(resumed.exhaustedBudget, null)
  assert.equal(resumed.finalText, 'complete answer')
})


test('budget-zero output admission does not compact when schemas exhaust the run allowance', async () => {
  let compactions = 0
  const result = await runAgenticLoop({
    budget: budget({ maxTokens: 30 }),
    callbacks: noopCallbacks(),
    compactContext: async () => {
      compactions += 1
      return [{ content: 'must not run', role: 'system' }]
    },
    contextPlan: { availableTokens: 1_000, targetTokens: 600, ...roomyWindow },
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    maxOutputTokens: 20,
    runInference: async () => finalAnswerInference('must not run'),
    tools: [{ description: 'x'.repeat(120), inputSchema: {}, toolName: 'large_schema' }],
  })

  assert.equal(compactions, 0)
  assert.equal(result.exhaustedBudget, null)
})



test('forced compaction re-admits its spend and rebuilt context before inference', async () => {
  const sink: InferenceResult['invocations'] = []
  let requestedOutputTokens: number | undefined
  await runAgenticLoop({
    budget: budget({ maxTokens: 100 }),
    callbacks: noopCallbacks(),
    compactContext: async () => {
      sink.push({ usage: { totalTokens: 40 } } as InferenceResult['invocations'][number])
      return [{ content: 'short', role: 'system' }]
    },
    // The save line sits at 45 tokens, so the run condenses before its first call.
    contextPlan: { availableTokens: 50, targetTokens: 30, windowTokens: 6_045, answerReserveTokens: 0,
      reservedInstructionTokens: 0 },
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: [{ content: 'x'.repeat(200), role: 'user' }],
    invocationSink: sink,
    maxOutputTokens: 80,
    runInference: async (_messages, _captured, options) => {
      requestedOutputTokens = options?.maxOutputTokens
      return finalAnswerInference('answer')
    },
    tools: [],
  })
  assert.equal(requestedOutputTokens, 44)
})

test('a length-limited turn gets one no-tools finalisation without replaying work', async () => {
  const noTools: boolean[] = []
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      calls += 1
      return calls === 1
        ? { ...finalAnswerInference('partial research'), finishReason: 'length' }
        : finalAnswerInference('concise answer from retained research')
    },
    tools: [{ description: 'would be dangerous if replayed', inputSchema: {}, toolName: 'write' }],
  })
  assert.equal(result.finalText, 'concise answer from retained research')
  assert.deepEqual(noTools, [false, true])
  assert.ok(result.messages.some((message) => message.role === 'system'
    && message.content === OUTPUT_LENGTH_FINALIZATION_INSTRUCTION))
})

test('a repeated provider length is not fabricated as a run token limit', async () => {
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({ maxTokens: 500_000 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async () => {
      calls += 1
      return { ...finalAnswerInference('partial answer'), finishReason: 'length' }
    },
    tools: [],
  })
  assert.equal(calls, 2)
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.incompleteReason, 'provider_output_limit')
  assert.match(result.finalText, /model provider reached its response limit again/)
})

test('an empty length-stopped reasoning turn continues authorized work once', async () => {
  const noTools: boolean[] = []
  let calls = 0
  let executions = 0
  let checkpoint: LoopResumeState | undefined
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 5, maxTokens: 500_000 }),
    callbacks: {
      ...noopCallbacks(),
      onCheckpoint: async (state) => {
        if (state.outputFinalizationPending) checkpoint = state
      },
    },
    executeTool: async () => {
      executions += 1
      return { inputSummary: 'authorized research', output: 'research complete', success: true }
    },
    initialMessages: initial,
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      calls += 1
      if (calls === 1) return { ...finalAnswerInference(''), finishReason: 'length' }
      if (calls === 2) return toolCallInference('')
      return finalAnswerInference('Research is complete.')
    },
    tools: [{ description: 'authorized research', inputSchema: {}, toolName: 'noop' }],
  })
  assert.equal(executions, 1)
  assert.deepEqual(noTools, [false, false, false])
  assert.equal(result.finalText, 'Research is complete.')
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.incompleteReason, null)
  assert.equal(checkpoint?.outputFinalizationNoTools, false)
  assert.ok(checkpoint?.messages.some((message) => message.role === 'system'
    && message.content === OUTPUT_LENGTH_UNFINISHED_WORK_INSTRUCTION))
})

test('a reclaimed empty-length continuation keeps its tool authority', async () => {
  let checkpoint: LoopResumeState | undefined
  await assert.rejects(runAgenticLoop({
    budget: budget({}),
    callbacks: {
      ...noopCallbacks(),
      onCheckpoint: async (state) => {
        if (!state.outputFinalizationPending) return
        checkpoint = state
        throw new Error('drain after empty-length checkpoint')
      },
    },
    executeTool: async () => ({ inputSummary: 'must not run before reclaim', output: '', success: true }),
    initialMessages: initial,
    runInference: async () => ({ ...finalAnswerInference(''), finishReason: 'length' }),
    tools: [{ description: 'authorized research', inputSchema: {}, toolName: 'noop' }],
  }), /drain after empty-length checkpoint/)
  assert.ok(checkpoint)

  const noTools: boolean[] = []
  let executions = 0
  let calls = 0
  const resumed = await runAgenticLoop({
    budget: budget({}), callbacks: noopCallbacks(), initialMessages: initial, resume: checkpoint,
    executeTool: async () => {
      executions += 1
      return { inputSummary: 'authorized research', output: 'done', success: true }
    },
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      calls += 1
      return calls === 1 ? toolCallInference('') : finalAnswerInference('Recovered completion.')
    },
    tools: [{ description: 'authorized research', inputSchema: {}, toolName: 'noop' }],
  })
  assert.deepEqual(noTools, [false, false])
  assert.equal(executions, 1)
  assert.equal(resumed.finalText, 'Recovered completion.')
})

test('a length-stopped tool frame is regenerated before any tool dispatch', async () => {
  let calls = 0
  let executions = 0
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 5 }),
    callbacks: noopCallbacks(),
    executeTool: async () => {
      executions += 1
      return { inputSummary: 'card', output: 'posted', success: true }
    },
    initialMessages: initial,
    runInference: async () => {
      calls += 1
      if (calls === 1) return { ...toolCallInference(''), finishReason: 'length' }
      if (calls === 2) return toolCallInference('')
      return finalAnswerInference('card posted')
    },
    tools: [{ description: 'post card', inputSchema: {}, toolName: 'noop' }],
  })
  assert.equal(executions, 1)
  assert.equal(result.finalText, 'card posted')
})

test('a prose-only recovery never dispatches a newly requested tool', async () => {
  let executions = 0
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 4 }), callbacks: noopCallbacks(),
    executeTool: async () => { executions += 1; return { inputSummary: 'x', output: 'x', success: true } },
    initialMessages: initial,
    runInference: async () => {
      calls += 1
      return calls === 1
        ? { ...finalAnswerInference('partial'), finishReason: 'length' }
        : toolCallInference('')
    },
    tools: [{ description: 'must not run', inputSchema: {}, toolName: 'noop' }],
  })
  assert.equal(executions, 0)
  assert.equal(result.incompleteReason, 'provider_output_limit')
})

test('an empty provider success keeps tools through one checkpointed recovery', async () => {
  const noTools: boolean[] = []
  let checkpoint: LoopResumeState | undefined
  let calls = 0
  let toolExecutions = 0
  await assert.rejects(runAgenticLoop({
    budget: budget({}),
    callbacks: {
      ...noopCallbacks(),
      onCheckpoint: async (state) => {
        if (!state.outputFinalizationPending) return
        checkpoint = {
          ...state,
          invocations: [...state.invocations],
          messages: [...state.messages],
          toolResults: { ...state.toolResults },
        }
        throw new Error('simulated worker drain after checkpoint')
      },
    },
    executeTool: async () => {
      toolExecutions += 1
      return { inputSummary: 'created board', output: 'board saved', success: true }
    },
    initialMessages: initial,
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      calls += 1
      if (calls === 1) return toolCallInference('')
      return finalAnswerInference('')
    },
    tools: [{ description: 'creates one board', inputSchema: {}, toolName: 'board_create' }],
  }), /simulated worker drain/)
  assert.equal(toolExecutions, 1, 'the completed side effect is not replayed')
  assert.deepEqual(noTools, [false, false])
  assert.ok(checkpoint)
  assert.equal(checkpoint.outputFinalizationReason, 'empty_output')
  assert.equal(checkpoint.outputFinalizationUsed, true)
  assert.equal(checkpoint.lengthFinalizationPending, true)
  assert.equal(checkpoint.lengthFinalizationUsed, true, 'a rolling older worker still sees that recovery was spent')
  assert.ok(checkpoint.messages.some((message) => message.role === 'system'
    && message.content === EMPTY_OUTPUT_FINALIZATION_INSTRUCTION))

  const resumedNoTools: boolean[] = []
  const resumed = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => {
      throw new Error('must not replay the completed board creation')
    },
    initialMessages: initial,
    resume: checkpoint,
    runInference: async (_messages, _captured, options) => {
      resumedNoTools.push(options?.noTools === true)
      return finalAnswerInference('The board is ready.')
    },
    tools: [{ description: 'creates one board', inputSchema: {}, toolName: 'board_create' }],
  })
  assert.equal(resumed.finalText, 'The board is ready.')
  assert.deepEqual(resumedNoTools, [false])
})

test('a second empty provider success surfaces a classified terminal reply', async () => {
  const noTools: boolean[] = []
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      calls += 1
      return finalAnswerInference('')
    },
    tools: [{ description: 'available for authorized recovery', inputSchema: {}, toolName: 'write' }],
  })

  assert.equal(calls, 2)
  assert.deepEqual(noTools, [false, false])
  assert.equal(result.finalText, EMPTY_OUTPUT_TERMINAL_MESSAGE)
  assert.equal(result.incompleteReason, 'empty_provider_response')
})

test('a resumed run does not repeat an output-length finalisation', async () => {
  let calls = 0
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    resume: resumeStateFrom({ outputFinalizationReason: 'length', outputFinalizationUsed: true }),
    runInference: async () => {
      calls += 1
      return { ...finalAnswerInference('retained partial'), finishReason: 'length' }
    },
    tools: [],
  })
  assert.equal(calls, 1)
  assert.match(result.finalText, /retained partial/)
  assert.match(result.finalText, /response limit/)
})

test('a reclaimed output-length recovery never re-enables tools', async () => {
  const noTools: boolean[] = []
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => {
      throw new Error('must not dispatch a tool during recovery')
    },
    initialMessages: initial,
    resume: resumeStateFrom({
      outputFinalizationPending: true,
      outputFinalizationReason: 'length',
      outputFinalizationUsed: true,
      messages: [
        ...initial,
        { content: 'partial research', role: 'assistant' },
        { content: OUTPUT_LENGTH_FINALIZATION_INSTRUCTION, role: 'system' },
      ],
    }),
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      return finalAnswerInference('recovered concise answer')
    },
    tools: [{ description: 'must stay absent', inputSchema: {}, toolName: 'write' }],
  })
  assert.equal(result.finalText, 'recovered concise answer')
  assert.deepEqual(noTools, [true])
})

test('a legacy-only pending finalisation checkpoint resumes no-tools recovery', async () => {
  const noTools: boolean[] = []
  const legacy: Partial<LoopResumeState> & {
    lengthFinalizationPending?: boolean
    lengthFinalizationUsed?: boolean
  } = {
    ...resumeStateFrom({
    messages: [
      ...initial,
      { content: 'partial research', role: 'assistant' },
      { content: OUTPUT_LENGTH_FINALIZATION_INSTRUCTION, role: 'system' },
    ],
    }),
  }
  legacy.lengthFinalizationPending = true
  legacy.lengthFinalizationUsed = true
  delete legacy.outputFinalizationPending
  delete legacy.outputFinalizationReason
  delete legacy.outputFinalizationUsed

  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => {
      throw new Error('legacy recovery must not dispatch tools')
    },
    initialMessages: initial,
    resume: legacy as LoopResumeState,
    runInference: async (_messages, _captured, options) => {
      noTools.push(options?.noTools === true)
      return finalAnswerInference('recovered answer')
    },
    tools: [{ description: 'must stay absent', inputSchema: {}, toolName: 'write' }],
  })
  assert.equal(result.finalText, 'recovered answer')
  assert.deepEqual(noTools, [true])
})
