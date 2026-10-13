import assert from 'node:assert/strict'
import test from 'node:test'
import { runAgenticLoop } from './agentic-loop.js'
import type { AgenticLoopInput } from './agentic-loop-types.js'
import { GoalBudgetError } from '@nessie/team-admin'

const base = (): AgenticLoopInput => ({
  budget: { maxIterations: 100, maxToolCalls: 100, maxWallclockMs: 60_000,
    maxTokens: 1_000_000, maxCostCents: 1000, toolIdleLimitMs: 1000 },
  callbacks: { onIterationStart: async () => undefined, onTextDelta: async () => undefined,
    onToolCallStart: async () => undefined, onToolCallEnd: async () => undefined,
    onBudgetExhausted: async () => assert.fail('settled work is not budget exhaustion') },
  initialMessages: [{ role: 'user', content: 'Keep the admitted task and its completed work.' }], tools: [],
  executeTool: async () => ({ output: 'settled', success: true, inputSummary: 'settled' }),
  runInference: async () => { throw new Error('settled work must not ask the provider') },
})

test('a settled work owner stops spending and captures the terminal view', async () => {
  let prepares = 0
  const input = base()
  const result = await runAgenticLoop({ ...input, checkWorkSettled: async () => true,
    contextController: { prepare: async messages => { prepares += 1; return messages },
      maintain: async () => { throw new Error('no utility inference after settlement') } } })
  assert.equal(result.iterations, 0)
  assert.equal(result.cancelled, false)
  assert.notEqual(result.paused, true)
  assert.equal(result.exhaustedBudget, null)
  assert.equal(prepares, 1, 'the existing terminal path persists the closed view')
})

test('ordinary chat preserves work when its shared root refuses the next inference', async () => {
  const stops: string[] = []
  let persisted = ''
  const result = await runAgenticLoop({ ...base(),
    callbacks: { ...base().callbacks, onBudgetExhausted: async reason => { stops.push(reason) } },
    contextController: { prepare: async messages => { persisted = JSON.stringify(messages); return messages },
      maintain: async messages => messages },
    runInference: async () => {
      throw new GoalBudgetError('GOAL_BUDGET_EXHAUSTED', 'The next request cannot fit', {
        invocationId: 'denied', code: 'GOAL_BUDGET_EXHAUSTED', recordedAt: new Date().toISOString(),
        tokenLimit: 500000, tokensUsed: 361895, inputTokensReserved: 138105, outputTokensRequested: 8192,
        minimumOutputTokensReserved: 1, completionTokensReserved: 0, inputCannotFit: true,
      })
    },
  })
  assert.equal(result.rootInputAllowanceDenied, true)
  assert.equal(result.exhaustedBudget, 'root_allowance')
  assert.deepEqual(stops, ['root_allowance'])
  assert.equal(result.iterations, 1)
  assert.match(persisted, /Keep the admitted task/)
})

test('unknown shared-root usage remains a failure instead of a continuable budget stop', async () => {
  await assert.rejects(runAgenticLoop({ ...base(), runInference: async () => {
    throw new GoalBudgetError('GOAL_USAGE_UNKNOWN', 'Unknown execution usage')
  } }), (error: unknown) => error instanceof GoalBudgetError && error.code === 'GOAL_USAGE_UNKNOWN')
})

test('shared root exhaustion during completion review retains the produced answer as partial work', async () => {
  const result = await runAgenticLoop({ ...base(),
    callbacks: { ...base().callbacks, onBudgetExhausted: async () => undefined },
    reviewCompletion: async () => {
      throw new GoalBudgetError('GOAL_WALL_LIMIT', 'The goal wall-clock allowance is exhausted')
    },
    runInference: async () => ({ outputText: 'I found the packaging requirements.', invocations: [],
      provider: 'openai', model: 'fixture', correlationId: undefined, requestId: 'root-cap-review',
      finishReason: undefined, toolCalls: [] }),
  })
  assert.equal(result.exhaustedBudget, 'root_allowance')
  assert.equal(result.finalText, 'I found the packaging requirements.')
})

test('explicit Goal stops after tool-cap suspension with every sibling result closed', async () => {
  let inferenceCalls = 0
  let ownerSuspended = false
  let checksAfterSuspension = 0
  const result = await runAgenticLoop({ ...base(),
    callbacks: { ...base().callbacks, onBudgetExhausted: async () => undefined },
    checkWorkSettled: async () => {
      if (ownerSuspended) checksAfterSuspension += 1
      return ownerSuspended
    },
    runInference: async () => {
      inferenceCalls += 1
      return { outputText: 'I checked the available tools.', invocations: [], provider: 'openai',
        model: 'fixture', correlationId: undefined, requestId: 'root-cap-tool', finishReason: undefined,
        toolCalls: [
          { toolName: 'tool_catalog', arguments: {}, toolCallId: 'catalog-1' },
          { toolName: 'read_status', arguments: {}, toolCallId: 'status-1' },
        ] }
    },
    executeTool: async (toolName) => {
      if (toolName === 'read_status') return { output: 'status confirmed', inputSummary: 'status', success: true }
      ownerSuspended = true
      throw new GoalBudgetError('GOAL_TOOL_LIMIT', 'The shared goal tool allowance is exhausted')
    },
  })
  assert.equal(inferenceCalls, 1)
  assert.equal(checksAfterSuspension, 0, 'the suspended owner cannot turn the stop into a silent completion')
  assert.equal(result.exhaustedBudget, 'root_allowance')
  assert.equal(result.finalText, 'I checked the available tools.')
  assert(result.messages.some(message => message.role === 'tool' && message.toolCallId === 'catalog-1'))
  assert(result.messages.some(message => message.role === 'tool' && message.toolCallId === 'status-1'
    && message.content === 'status confirmed'))
})

test('a tool settling its owner retains its closed exchange without another model request', async () => {
  let settled = false
  let requests = 0
  let saved = ''
  const result = await runAgenticLoop({ ...base(), checkWorkSettled: async () => settled,
    contextController: { prepare: async messages => { saved = JSON.stringify(messages); return messages },
      maintain: async messages => messages },
    executeTool: async () => {
      settled = true
      return { output: 'Owner completed', inputSummary: 'complete owner', success: true }
    },
    runInference: async () => {
      requests += 1
      return { outputText: 'Verified work is complete.', invocations: [], provider: 'openai', model: 'fixture',
        correlationId: undefined, requestId: 'fixture-work-1', finishReason: undefined,
        toolCalls: [{ toolName: 'complete_work', arguments: {}, toolCallId: 'complete-1' }] }
    } })
  assert.equal(requests, 1)
  assert.equal(result.finalText, 'Verified work is complete.')
  assert.equal(result.cancelled, false)
  assert.notEqual(result.paused, true)
  assert.equal(result.exhaustedBudget, null)
  assert(result.messages.some(message => message.role === 'tool' && message.toolCallId === 'complete-1'))
  assert(saved.includes('Owner completed'))
  assert(saved.includes('Verified work is complete.'))
})

test('settlement observed during preparation prevents the following physical provider call', async () => {
  let settled = false
  const result = await runAgenticLoop({ ...base(), checkWorkSettled: async () => settled,
    contextController: { prepare: async messages => { settled = true; return messages },
      maintain: async messages => messages } })
  assert.equal(result.cancelled, false)
  assert.equal(result.exhaustedBudget, null)
  assert.equal(result.invocations.length, 0)
})

for (const disposition of ['paused', 'cancelled', 'settled'] as const) {
  test(`a ${disposition} owner observed after the provider stops before review or new effects`, async () => {
    let changed = false
    let tools = 0
    let reviews = 0
    const result = await runAgenticLoop({ ...base(),
      checkPaused: async () => changed && disposition === 'paused',
      checkCancelled: async () => changed && disposition === 'cancelled',
      checkWorkSettled: async () => changed && disposition === 'settled',
      executeTool: async () => { tools += 1; return { output: 'ran', success: true, inputSummary: 'ran' } },
      reviewCompletion: async () => { reviews += 1; throw new Error('work changed before review') },
      runInference: async () => {
        changed = true
        return { outputText: 'Meaningful work before the owner changed.', invocations: [], provider: 'openai',
          model: 'fixture', correlationId: undefined, requestId: 'fixture-owner-changed', finishReason: undefined,
          toolCalls: disposition === 'paused' ? []
            : [{ toolName: 'new_effect', arguments: {}, toolCallId: 'undispatched-effect' }] }
      } })
    assert.equal(result.paused === true, disposition === 'paused')
    assert.equal(result.cancelled, disposition === 'cancelled')
    assert.equal(result.finalText, 'Meaningful work before the owner changed.')
    assert.equal(result.exhaustedBudget, null)
    assert.equal(tools, 0)
    assert.equal(reviews, 0)
  })
}

test('the ordered effect probe identifies its boundary without settling sibling work', async () => {
  let completed = 0
  const observed: Array<'effects' | undefined> = []
  const result = await runAgenticLoop({ ...base(), dispatchesInOrder: () => true,
    checkWorkSettled: async boundary => {
      observed.push(boundary)
      return boundary !== 'effects' && completed > 0
    },
    executeTool: async () => {
      completed += 1
      return { output: 'helper admitted', success: true, inputSummary: 'admit helper' }
    },
    runInference: async () => ({ outputText: 'Admit both helpers before awaiting their results.', invocations: [],
      provider: 'openai', model: 'fixture', correlationId: undefined, requestId: 'fixture-sibling-batch',
      finishReason: undefined, toolCalls: [0, 1].map(index => ({ toolName: 'spawn_subtask', arguments: {},
        toolCallId: `sibling-${index}` })) }) })
  assert.equal(completed, 2)
  assert.equal(observed.filter(boundary => boundary === 'effects').length, 2)
  assert.equal(result.cancelled, false)
  assert.notEqual(result.paused, true)
  assert.equal(result.messages.filter(message => message.role === 'tool').length, 2)
})
