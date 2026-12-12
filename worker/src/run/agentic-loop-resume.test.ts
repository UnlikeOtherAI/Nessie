import assert from 'node:assert/strict'
import test from 'node:test'
import { type InferenceResult, type ProviderMessage } from '@nessie/runtime'
import { runAgenticLoop } from './agentic-loop.js'
import type { LoopResumeState } from './loop-resume.js'
import {
  resumeStateFrom, budget, toolCallInference, noopCallbacks, initial, finalAnswerInference,
} from './agentic-loop.fixture.js'

test('a resumed run inherits the breaker counts its earlier executions earned', async () => {
  let executions = 0
  let call = 0
  const states: LoopResumeState[] = []

  const result = await runAgenticLoop({
    budget: budget({ maxIterations: 5 }),
    callbacks: {
      ...noopCallbacks(),
      onCheckpoint: async (state) => {
        states.push(state)
      },
    },
    executeTool: async () => {
      executions += 1
      return { inputSummary: 'flaky', output: 'upstream said no', success: false }
    },
    initialMessages: initial,
    // Two failures already, on an executor that has since died.
    resume: resumeStateFrom({ toolFailureCounts: { flaky: 2 } }),
    runInference: async () => call >= 3 ? finalAnswerInference('tool unavailable') : ({
      ...toolCallInference('trying again'),
      // Distinct ids and arguments: a repeated call would be answered from the
      // recorder or stopped by loop detection, and neither is what is on trial.
      toolCalls: [{ arguments: { n: (call += 1) }, toolCallId: `tc-${call}`, toolName: 'flaky' }],
    }),
    tools: [],
  })

  assert.equal(
    executions,
    1,
    'the third failure trips the breaker, so only one more call ever reaches the tool',
  )
  assert.ok(
    result.messages.some((message) => message.role === 'tool'
      && typeof message.content === 'string'
      && message.content.includes('disabled after 3 consecutive failures')),
    'and the model is told the tool is disabled instead of being handed a fourth failure',
  )
  assert.deepEqual(
    states.at(-1)?.toolFailureCounts,
    { flaky: 3 },
    'the count the next executor inherits carries this execution\'s failure too',
  )
})

test('a resumed run does not get a fresh retry budget', async () => {
  let attempts = 0
  const originalError = new Error('json parse error: unexpected token')
  await assert.rejects(runAgenticLoop({
    budget: budget({ maxIterations: 5 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    // Six retries is the whole allowance; earlier executions spent it.
    resume: resumeStateFrom({ retriesUsed: 6 }),
    runInference: async () => {
      attempts += 1
      throw originalError
    },
    tools: [],
  }), error => error === originalError)

  assert.equal(attempts, 1, 'a spent budget buys no further attempt')

})

test('the retries an execution spends are carried in its checkpoints', async () => {
  const states: LoopResumeState[] = []
  let attempts = 0

  await runAgenticLoop({
    budget: budget({ maxIterations: 3 }),
    callbacks: {
      ...noopCallbacks(),
      onCheckpoint: async (state) => {
        states.push(state)
      },
    },
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('json parse error: unexpected token')
      return attempts < 3 ? toolCallInference('recovered') : finalAnswerInference('done')
    },
    tools: [],
  })

  assert.equal(attempts > 1, true, 'the format error was retried at least once')
  assert.equal(
    states.at(-1)?.retriesUsed,
    1,
    'so the next executor starts one retry down rather than at six',
  )
})

test('a turn\'s reasoning rides on its assistant message so the provider can have it back', async () => {
  // DeepSeek refuses a tool-result round (HTTP 400) unless every assistant
  // turn's reasoning_content is replayed; the loop is where that turn is built.
  let observed: ProviderMessage[] = []
  let calls = 0
  await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'noop', output: 'ran', success: true }),
    initialMessages: initial,
    runInference: async (messages) => {
      calls += 1
      if (calls === 1) {
        return { ...toolCallInference('calling the tool'), reasoningText: 'The tool has what I need.' }
      }
      observed = messages
      return { ...toolCallInference('done'), toolCalls: [] }
    },
    tools: [],
  })
  const assistant = observed.find((message) => message.role === 'assistant')
  assert.equal(assistant?.role === 'assistant' && assistant.reasoning, 'The tool has what I need.')
  assert.equal(assistant?.role === 'assistant' && assistant.content, 'calling the tool')
})

// Loop detection: every tool's third identical call is refused, except the
// observation tools, whose identical calls count only while consecutive.

const scriptedCalls = (calls: Array<{ args: Record<string, unknown>; name: string }>) => {
  let turn = 0
  return async (): Promise<InferenceResult> => {
    const next = calls[turn]
    turn += 1
    return next
      ? { ...toolCallInference(''), toolCalls: [{ arguments: next.args, toolCallId: `tc-${turn}`, toolName: next.name }] }
      : { ...toolCallInference('done'), toolCalls: [] }
  }
}

const userInstructions = (messages: ProviderMessage[]): string[] =>
  messages.flatMap((message) => (
    message.role === 'user' && typeof message.content === 'string' && message.content !== 'go'
      ? [message.content]
      : []
  ))

test('watching a catalog four times in a row gets the observation nudge, not the stop order', async () => {
  const dispatched: string[] = []
  const list = { args: { server: 'kelpie' }, name: 'executor_mcp_tools' }
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async (_name, _args, toolCallId) => {
      dispatched.push(toolCallId)
      return { inputSummary: 'list', output: 'the same catalog', success: true }
    },
    initialMessages: initial,
    runInference: scriptedCalls([list, list, list, list]),
    tools: [],
  })
  assert.deepEqual(dispatched, ['tc-1', 'tc-2', 'tc-3'], 'three in a row run; the fourth is refused')
  assert.deepEqual(userInstructions(result.messages), [
    'The result has not changed. Wait with a different call, or tell the person where things stand and end your turn.',
  ])
})

test('an observation interleaved with other work is never refused', async () => {
  const dispatched: string[] = []
  const list = { args: { server: 'kelpie' }, name: 'executor_mcp_tools' }
  const calls = [1, 2, 3, 4, 5].flatMap((n) => [list, { args: { n }, name: 'noop' }])
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async (_name, _args, toolCallId) => {
      dispatched.push(toolCallId)
      return { inputSummary: 'ran', output: 'ran', success: true }
    },
    initialMessages: initial,
    runInference: scriptedCalls(calls),
    tools: [],
  })
  assert.equal(dispatched.length, calls.length)
  assert.deepEqual(userInstructions(result.messages), [])
})

test('an ordinary tool still stops at its third identical call', async () => {
  const dispatched: string[] = []
  const search = { args: { q: 'same' }, name: 'kb_search' }
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    executeTool: async (_name, _args, toolCallId) => {
      dispatched.push(toolCallId)
      return { inputSummary: 'search', output: 'nothing new', success: true }
    },
    initialMessages: initial,
    runInference: scriptedCalls([search, search, search]),
    tools: [],
  })
  assert.deepEqual(dispatched, ['tc-1', 'tc-2'])
  assert.deepEqual(userInstructions(result.messages), [
    'You are repeating the same tool call. Stop and produce a final answer with the information you already have.',
  ])
})

test('a resumed run ignores loop counts checkpointed under the old rule', async () => {
  const dispatched: string[] = []
  const states: LoopResumeState[] = []
  const search = { args: { q: 'same' }, name: 'kb_search' }
  await runAgenticLoop({
    budget: budget({}),
    callbacks: { ...noopCallbacks(), onCheckpoint: async (state) => { states.push(state) } },
    executeTool: async (_name, _args, toolCallId) => {
      dispatched.push(toolCallId)
      return { inputSummary: 'search', output: 'nothing new', success: true }
    },
    initialMessages: initial,
    // Two identical calls already counted by the previous rule's unprefixed key.
    resume: resumeStateFrom({ signatureCounts: { [`kb_search:${JSON.stringify({ q: 'same' })}`]: 2 } }),
    runInference: scriptedCalls([search]),
    tools: [],
  })
  assert.deepEqual(dispatched, ['tc-1'], 'the call runs: the old count is not read as a third repeat')
  const saved = Object.keys(states.at(-1)?.signatureCounts ?? {})
  assert.equal(saved.length, 1)
  assert.equal(saved.some((key) => key.startsWith('kb_search:')), false, 'the old key is not carried forward')
})

test('a Stop pressed during a batch of executor calls sends none of the rest', async () => {
  const dispatched: string[] = []
  let stopped = false
  const result = await runAgenticLoop({
    budget: budget({}),
    callbacks: noopCallbacks(),
    checkCancelled: async () => stopped,
    dispatchesInOrder: (name) => name.startsWith('executor_'),
    executeTool: async (_name, _args, toolCallId) => {
      dispatched.push(toolCallId)
      stopped = true
      return { inputSummary: 'call', output: 'done on the machine', success: true }
    },
    initialMessages: initial,
    runInference: async () => ({
      ...toolCallInference(''),
      toolCalls: [1, 2, 3].map((n) => ({ arguments: { n }, toolCallId: `exec-${n}`, toolName: 'executor_mcp_call' })),
    }),
    tools: [],
  })
  // The loop's own probe after the batch ends the run; the batch's probe is
  // what kept the second and third calls, each worth a full command TTL,
  // from being sent first.
  assert.deepEqual(dispatched, ['exec-1'])
  assert.equal(result.cancelled, true)
})

test('a run taken over in place tells the model once, before its first new turn', async () => {
  const note = 'Platform note: interrupted and resumed.'
  const seen: ProviderMessage[][] = []
  let call = 0
  await runAgenticLoop({
    budget: budget({ maxIterations: 5 }),
    callbacks: noopCallbacks(),
    executeTool: async () => ({ inputSummary: 'step', output: 'done', success: true }),
    initialMessages: initial,
    resume: resumeStateFrom({}),
    resumeInstruction: note,
    runInference: async (messages) => {
      seen.push([...messages])
      call += 1
      return call === 1 ? { ...toolCallInference('one more step'),
        toolCalls: [{ arguments: {}, toolCallId: 'after-resume', toolName: 'step' }] } : finalAnswerInference('finished')
    },
    tools: [],
  })
  const notes = (messages: ProviderMessage[]) => messages.filter(message => message.content === note).length
  assert.equal(notes(seen[0]!), 1, 'the first turn after the takeover carries the note')
  assert.equal(notes(seen.at(-1)!), 1, 'later turns keep the one note and add no other')
})
